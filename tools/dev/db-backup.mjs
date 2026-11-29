// Sao lưu toàn bộ dữ liệu của cửa hàng ra một thư mục để chuyển sang máy khác (người nhận dùng tools/dev/db-restore.mjs).
//
// Dùng:  npm run db:backup                     -> ../_sao-luu/<ngày giờ>-database
//        npm run db:backup -- <thư mục>        -> thư mục chỉ định
//        npm run db:backup -- --no-neo4j       -> bỏ knowledge graph (khỏi phải dừng Neo4j)
//
// Gồm:
// - PostgreSQL của backend (container cosmetics-postgres): catalog_db, order_db, user_access_db, booking_db, keycloak_db
// - PostgreSQL của chatbot (container cosmetics-chatbot-postgres): smart_cosmetics, langgraph
// - Knowledge graph Neo4j của chatbot: dừng Neo4j khoảng nửa phút để `neo4j-admin database dump` (bản Community chỉ dump
//   được khi database tắt), rồi bật lại.
// Mỗi database PostgreSQL là một tệp `pg_dump -Fc` (nén, giữ chủ sở hữu và quyền: các role có cùng tên trên máy nhận vì
// cùng do docker/postgres/init tạo). Kèm manifest.json (dung lượng, sha256) và HUONG-DAN-NAP.md.
// Không in mật khẩu; tệp sao lưu CÓ dữ liệu khách hàng, mật khẩu đã băm và khoá client của Keycloak: chỉ gửi người tin cậy.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const args = process.argv.slice(2);
const withNeo4j = !args.includes('--no-neo4j');
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const outDir = resolve(args.find((arg) => !arg.startsWith('--')) ?? join(ROOT, '..', '_sao-luu', `${stamp}-database`));

const POSTGRES = [
  { container: 'cosmetics-postgres', databases: ['catalog_db', 'order_db', 'user_access_db', 'booking_db', 'keycloak_db'] },
  { container: 'cosmetics-chatbot-postgres', databases: ['smart_cosmetics', 'langgraph'] },
];
const NEO4J_CONTAINER = 'cosmetics-chatbot-neo4j';

const isRunning = (container) => {
  const result = spawnSync('docker', ['inspect', '-f', '{{.State.Running}}', container], { encoding: 'utf8' });
  return result.status === 0 && result.stdout.trim() === 'true';
};

/** Chạy lệnh, ghi stdout thẳng vào tệp (dữ liệu nhị phân, không đi qua bộ nhớ). */
const runToFile = (command, commandArgs, file) =>
  new Promise((done, fail) => {
    const output = createWriteStream(file);
    const child = spawn(command, commandArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stdout.pipe(output);
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', fail);
    // Chờ CẢ tiến trình kết thúc lẫn tệp ghi xong (thứ tự hai sự kiện không cố định).
    const exited = new Promise((resolveExit) => child.on('close', resolveExit));
    const written = new Promise((resolveWrite, rejectWrite) => {
      output.on('close', resolveWrite);
      output.on('error', rejectWrite);
    });
    Promise.all([exited, written])
      .then(([code]) => (code === 0 ? done() : fail(new Error(stderr.trim().split('\n').pop() || `mã ${code}`))))
      .catch(fail);
  });

const sha256 = (file) =>
  new Promise((done, fail) => {
    const hash = createHash('sha256');
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => done(hash.digest('hex')))
      .on('error', fail);
  });

const sizeOf = (file) => `${(statSync(file).size / 1024 / 1024).toFixed(1)} MB`;

const main = async () => {
  mkdirSync(outDir, { recursive: true });
  const files = [];

  for (const { container, databases } of POSTGRES) {
    if (!isRunning(container)) throw new Error(`Container ${container} chưa chạy (npm run docker:start:everything).`);
    for (const database of databases) {
      const file = join(outDir, `${container.replace('cosmetics-', '')}__${database}.dump`);
      process.stdout.write(`▶ ${database} (${container}) … `);
      await runToFile(
        'docker',
        ['exec', container, 'sh', '-c', `pg_dump -U "$POSTGRES_USER" -Fc -d ${database}`],
        file,
      );
      files.push({ kind: 'postgres', container, database, file: basename(file), size: sizeOf(file), sha256: await sha256(file) });
      console.log(sizeOf(file));
    }
  }

  if (withNeo4j) {
    if (!isRunning(NEO4J_CONTAINER)) throw new Error(`Container ${NEO4J_CONTAINER} chưa chạy.`);
    const volume = spawnSync(
      'docker',
      ['inspect', '-f', '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}', NEO4J_CONTAINER],
      { encoding: 'utf8' },
    ).stdout.trim();
    const image = spawnSync('docker', ['inspect', '-f', '{{.Config.Image}}', NEO4J_CONTAINER], { encoding: 'utf8' }).stdout.trim();
    if (!volume || !image) throw new Error('Không đọc được volume / image của Neo4j.');
    process.stdout.write('▶ Neo4j: dừng tạm để dump … ');
    spawnSync('docker', ['stop', NEO4J_CONTAINER], { stdio: 'ignore' });
    try {
      const result = spawnSync(
        'docker',
        [
          'run', '--rm', '-v', `${volume}:/data`, '-v', `${outDir}:/backup`, '--entrypoint', 'neo4j-admin', image,
          'database', 'dump', 'neo4j', '--to-path=/backup', '--overwrite-destination=true',
        ],
        { encoding: 'utf8' },
      );
      if (result.status !== 0) throw new Error(result.stderr.trim().split('\n').pop() || 'neo4j-admin lỗi');
    } finally {
      spawnSync('docker', ['start', NEO4J_CONTAINER], { stdio: 'ignore' });
    }
    const file = join(outDir, 'neo4j.dump');
    files.push({ kind: 'neo4j', container: NEO4J_CONTAINER, database: 'neo4j', file: 'neo4j.dump', size: sizeOf(file), sha256: await sha256(file) });
    console.log(`${sizeOf(file)} (đã bật lại Neo4j)`);
  }

  const commit = spawnSync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(
    join(outDir, 'manifest.json'),
    JSON.stringify({ createdAt: new Date().toISOString(), backendCommit: commit, files }, null, 2),
  );
  writeFileSync(join(outDir, 'HUONG-DAN-NAP.md'), GUIDE);
  console.log(`\nXong: ${outDir}`);
  console.log('Tệp có dữ liệu khách hàng, mật khẩu đã băm và khoá Keycloak: chỉ gửi cho người tin cậy.');
};

const GUIDE = `# Nạp bản sao lưu dữ liệu LuxBerry

Bản sao lưu gồm PostgreSQL của backend (5 database), PostgreSQL của chatbot (2 database) và knowledge graph Neo4j.
Xem \`manifest.json\` để biết commit backend lúc sao lưu và mã sha256 của từng tệp.

## Cần trước
1. Clone đủ 3 repo cạnh nhau: Smart-Cosmetics-Backend, Smart-Cosmetics-Frontend, smart-cosmetics-chatbot, checkout đúng
   commit trong manifest (hoặc mới hơn).
2. Tạo \`.env\` cho backend và chatbot. Giữ NGUYÊN tên database / tài khoản mặc định (*_DB_NAME, *_DB_USERNAME).
   Để đăng nhập dùng được ngay, \`KEYCLOAK_CLIENT_SECRET\` phải giống máy gốc (xin người gửi qua kênh riêng),
   hoặc sau khi nạp vào Keycloak (realm smart-cosmetics → Clients → Credentials → Regenerate) rồi dán vào .env.

## Nạp
\`\`\`sh
cd Smart-Cosmetics-Backend
npm install
npm run docker:start:provider                       # tạo PostgreSQL, Redis, Kafka, Keycloak (volume mới)
docker compose -f ../smart-cosmetics-chatbot/docker-compose.yml up -d postgres neo4j
npm run db:restore -- "<đường dẫn thư mục sao lưu này>"
npm run docker:start:everything
\`\`\`
\`db:restore\` tạo database / tài khoản còn thiếu, dừng Keycloak và Neo4j trong lúc nạp, nạp đè từng database rồi bật lại.

## Lưu ý
- Dữ liệu có thông tin khách hàng (dữ liệu mẫu và tài khoản thử), mật khẩu đã băm: không đăng lên nơi công khai.
- Ảnh sản phẩm tải lên trong trang quản trị nằm trên Cloudflare R2, không nằm trong bản sao lưu: máy nhận cần cùng cấu
  hình R2_* trong .env để thấy các ảnh đó.
`;

main().catch((error) => {
  console.error(`\n✗ Sao lưu thất bại: ${error.message}`);
  spawnSync('docker', ['start', NEO4J_CONTAINER], { stdio: 'ignore' });
  process.exit(1);
});
