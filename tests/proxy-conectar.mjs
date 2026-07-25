/*
 * Proxy CONNECT local para las pruebas.
 *
 * Solo hace falta en entornos donde el navegador no tiene salida directa a
 * internet (contenedores de CI, sandboxes con proxy de egreso). En una maquina
 * normal no se usa: se lanza Playwright sin `--proxy-server` y ya esta.
 *
 * Escucha CONNECT del navegador y lo encadena al proxy del entorno
 * (HTTPS_PROXY), que es quien tiene permiso de salida.
 *
 *   node tests/proxy-conectar.mjs 8124
 */
import http from 'node:http';
import net from 'node:net';

const PUERTO = Number(process.argv[2] || 8124);
const ARRIBA = process.env.HTTPS_PROXY || process.env.https_proxy;

function upstream() {
  if (!ARRIBA) return null;
  const u = new URL(ARRIBA);
  return { host: u.hostname, port: Number(u.port || 80) };
}

const servidor = http.createServer((req, res) => {
  // Este proxy solo tunela HTTPS; el HTTP plano de las pruebas es local y no
  // deberia pasar por aqui.
  res.writeHead(405, { 'Content-Type': 'text/plain' });
  res.end('Solo se admite CONNECT.\n');
});

servidor.on('connect', (req, clientSocket, head) => {
  const [host, puerto] = req.url.split(':');
  const arriba = upstream();

  function fallo(motivo) {
    try {
      clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      clientSocket.destroy();
    } catch (e) { /* el cliente ya cerro */ }
    if (process.env.DEBUG_PROXY) console.error('[proxy] fallo', req.url, motivo);
  }

  if (!arriba) {
    // Sin proxy de entorno: salida directa.
    const directo = net.connect(Number(puerto) || 443, host, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) directo.write(head);
      directo.pipe(clientSocket);
      clientSocket.pipe(directo);
    });
    directo.on('error', (e) => fallo(e.message));
    return;
  }

  const arribaSocket = net.connect(arriba.port, arriba.host, () => {
    arribaSocket.write(
      `CONNECT ${host}:${puerto || 443} HTTP/1.1\r\n` +
      `Host: ${host}:${puerto || 443}\r\n` +
      'Proxy-Connection: keep-alive\r\n\r\n'
    );
  });

  let cabecerasLeidas = false;
  let buffer = Buffer.alloc(0);

  arribaSocket.on('data', (chunk) => {
    if (cabecerasLeidas) return;
    buffer = Buffer.concat([buffer, chunk]);
    const fin = buffer.indexOf('\r\n\r\n');
    if (fin === -1) return;

    const cabeceras = buffer.slice(0, fin).toString();
    cabecerasLeidas = true;
    if (!/^HTTP\/1\.[01] 200/.test(cabeceras)) {
      return fallo('respuesta del proxy: ' + cabeceras.split('\r\n')[0]);
    }

    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    const resto = buffer.slice(fin + 4);
    if (resto.length) clientSocket.write(resto);
    if (head && head.length) arribaSocket.write(head);

    arribaSocket.pipe(clientSocket);
    clientSocket.pipe(arribaSocket);
  });

  arribaSocket.on('error', (e) => fallo(e.message));
  clientSocket.on('error', () => arribaSocket.destroy());
});

servidor.listen(PUERTO, '127.0.0.1', () => {
  console.log(`proxy CONNECT en 127.0.0.1:${PUERTO}` + (ARRIBA ? ` encadenado a ${ARRIBA}` : ' (salida directa)'));
});
