// Gọi thử một @MessagePattern qua TCP mà không cần BFF.
// Dùng:  node tools/dev/tcp-call.mjs <cổng> <pattern> '<json data>'
//   vd.  node tools/dev/tcp-call.mjs 4402 catalog.product.get_by_codes '{"codes":["SP000001"]}'
// Payload gửi đi có dạng { data, processId } đúng như TcpClient của BFF.
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';

const [port, pattern, json = '{}'] = process.argv.slice(2);
if (!Number(port) || !pattern) {
  console.error("Dùng: node tools/dev/tcp-call.mjs <cổng> <pattern> '<json data>'");
  process.exit(1);
}
const client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: 'localhost', port: Number(port) } });
try {
  const result = await firstValueFrom(client.send(pattern, { data: JSON.parse(json), processId: 'tcp-call-' + Date.now() }));
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error('LỖI:', JSON.stringify(error, null, 2));
  process.exitCode = 1;
} finally {
  await client.close();
}
