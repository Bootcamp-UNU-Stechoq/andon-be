// Pintu kirim ke layar Andon (P9), `src/realtime.js` di modul. Handler event
// /production, layanan REST, dan cron memanggil fungsi di sini SETELAH
// menyimpan (COMMIT), tanpa perlu memegang objek Socket.IO.
//
// HTTP API, kedua namespace, dan cron berjalan di satu proses Node, sehingga
// handler /production bisa langsung mengirim ke /andon. Bila kelak API
// dijalankan di beberapa proses atau server, dibutuhkan perantara seperti
// Socket.IO Redis adapter atau LISTEN/NOTIFY PostgreSQL.
//
// Sebelum init (misalnya tes yang tidak memasang Socket.IO) semua fungsi diam.

let io = null;

export const andonRoom = (machineCode) => `andon:${machineCode}`;
/** Papan seluruh mesin (P12). Sengaja tidak berawalan `andon:` (awalan room per mesin). */
export const OVERVIEW_ROOM = 'overview';
export const userRoom = (userId) => `user:${userId}`;

export function init(instance) {
  io = instance;
}

const andonNsp = () => io?.of('/andon');

/** Ada layar yang sedang menonton mesin ini? Bila tidak, tidak perlu menghitung apa pun. */
export function watching(machineCode) {
  return (andonNsp()?.adapter.rooms.get(andonRoom(machineCode))?.size ?? 0) > 0;
}

/** Kode mesin yang sedang ditonton setidaknya satu layar. */
export function watchedMachineCodes() {
  const rooms = andonNsp()?.adapter.rooms;
  if (!rooms) return [];
  return [...rooms.keys()].filter((name) => name.startsWith('andon:')).map((name) => name.slice('andon:'.length));
}

/** Perubahan untuk layar yang menonton satu mesin. Selalu nilai mutlak, bukan selisih. */
export function andon(machineCode, change) {
  andonNsp()?.to(andonRoom(machineCode)).emit('andon:change', {
    ...change, machineCode, serverTime: new Date().toISOString(),
  });
}

/** Ada papan seluruh mesin yang sedang dibuka? */
export function overviewWatching() {
  return (andonNsp()?.adapter.rooms.get(OVERVIEW_ROOM)?.size ?? 0) > 0;
}

/** Baris terbaru satu mesin untuk papan; menggantikan baris lama, bukan selisih. */
export function overview(row) {
  andonNsp()?.to(OVERVIEW_ROOM).emit('overview:change', { ...row, serverTime: new Date().toISOString() });
}

/** Putuskan semua socket seorang pengguna; FE menyambung ulang dan izinnya diperiksa lagi. */
export function disconnectUser(userId) {
  for (const namespace of ['/production', '/andon']) io?.of(namespace).in(userRoom(userId)).disconnectSockets();
}

/** Peringatan lini untuk SEMUA layar Andon. */
export function alertLine(payload) {
  andonNsp()?.emit('alert:line', { ...payload, serverTime: new Date().toISOString() });
}

/** Jumlah socket Playground yang tersambung (informasi /ready, P11); null bila Socket.IO belum dipasang. */
export async function playgroundCount() {
  return io ? (await io.of('/production').fetchSockets()).length : null;
}
