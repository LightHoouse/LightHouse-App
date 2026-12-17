// Each recipe is a set of objects on a 1000 x 700 drawing surface.
// Text stays in the reference design. The recording contains only the typing event.
const rect = (x, y, w, h) => ({ tool: 'Rectangle', x, y, w, h });
const oval = (x, y, w, h) => ({ tool: 'Oval', x, y, w, h });
const line = (x, y, w, h) => ({ tool: 'Line', x, y, w, h });
const triangle = (x, y, w, h) => ({ tool: 'Triangle', x, y, w, h });
const label = (text, x, y, w = 200) => ({ tool: 'Text', text, x, y, w, h: 30 });
const repeat = (count, make) => Array.from({ length: count }, (_, i) => make(i)).flat();

// Five different screens in each product flow. Each has its own fields and content.
const products = [
  ['Kelas', 'Masuk kelas', 'Kode kelas', 'Nama mahasiswa', 'Praktikum', 'Jadwal lab', 'Materi', 'Kumpulkan tugas'],
  ['Kereta', 'Cari tiket', 'Stasiun asal', 'Tujuan', 'Keberangkatan', 'Kursi', 'Gerbong', 'Pesan tiket'],
  ['Klinik', 'Daftar pasien', 'Nomor pasien', 'Tanggal lahir', 'Dokter', 'Konsultasi', 'Poli', 'Buat janji'],
  ['Perpustakaan', 'Akses anggota', 'Nomor anggota', 'PIN', 'Buku', 'Masa pinjam', 'Rak', 'Pinjam buku'],
  ['Toko', 'Login pembeli', 'Email', 'Kata sandi', 'Produk', 'Keranjang', 'Stok', 'Bayar pesanan'],
  ['Hotel', 'Cari kamar', 'Lokasi', 'Jumlah tamu', 'Kamar', 'Fasilitas', 'Lantai', 'Reservasi'],
  ['Musik', 'Buat akun', 'Nama pengguna', 'Email', 'Album', 'Daftar putar', 'Artis', 'Simpan album'],
  ['Proyek', 'Gabung tim', 'Undangan', 'Nama tim', 'Tugas', 'Tenggat', 'Prioritas', 'Selesaikan tugas'],
  ['Restoran', 'Cari meja', 'Cabang', 'Waktu', 'Menu', 'Pesanan', 'Porsi', 'Pesan makanan'],
  ['Dompet', 'Login nasabah', 'Nomor HP', 'PIN', 'Transaksi', 'Saldo', 'Penerima', 'Kirim uang'],
];

function screens([brand, entry, first, second, item, list, detail, action], index) {
  const frame = { tool: 'Frame', x: 20, y: 20, w: 960, h: 660 };
  const icons = [
    [rect(55, 52, 55, 39), line(82, 52, 0, 39)],
    [rect(55, 44, 52, 43), oval(59, 87, 14, 14), oval(88, 87, 14, 14)],
    [oval(55, 48, 48, 48), line(79, 56, 0, 32), line(63, 72, 32, 0)],
    [rect(55, 49, 17, 46), rect(75, 53, 15, 42), line(93, 49, 12, 46)],
    [rect(55, 62, 50, 35), oval(68, 45, 24, 24)],
    [rect(55, 49, 49, 49), rect(72, 75, 15, 23)],
    [oval(55, 79, 24, 18), line(79, 88, 0, -40), line(79, 48, 26, 8)],
    [rect(55, 49, 46, 46), line(63, 72, 12, 12), line(75, 84, 19, -25)],
    [oval(55, 47, 50, 50), oval(64, 56, 32, 32)],
    [rect(55, 51, 48, 43), rect(84, 64, 25, 17)],
  ];
  const header = [frame, ...icons[index], label(brand, 120, 60), line(50, 118, 900, 0)];
  const button = (text, y) => [rect(300, y, 400, 60), label(text, 330, y + 15, 330)];
  const field = (text, y) => [label(text, 300, y), rect(300, y + 36, 400, 54)];
  const columns = 2 + index % 3;
  const width = Math.floor(870 / columns);
  const split = 415 + index * 12;
  return [
    [entry, [...header, label(entry, 300, 150), ...field(first, 215), ...field(second, 340),
      ...button('Lanjut', 480), rect(300, 575, 22, 22), label('Ingat saya', 340, 572)]],
    ['Katalog ' + item, [...header, label(item, 65, 145), rect(490, 140, 440, 48), oval(505, 150, 24, 24),
      ...repeat(columns, i => {
        const x = 65 + i * width;
        return [rect(x, 220, width - 18, 360), rect(x + 15, 235, width - 48, 175),
          label(item + ' ' + (i + 1), x + 18, 432, width - 60), line(x + 18, 490, width - 65, 0),
          label(detail, x + 18, 510, width - 60)];
      })]],
    ['Detail ' + item, [...header, rect(60, 160, split - 100, 315), line(60, 160, split - 100, 315),
      line(60, 475, split - 100, -315), label(item, split, 175), label(detail, split, 249),
      rect(split, 300, 915 - split, 55), label(list, split, 399), line(split, 455, 915 - split, 0),
      ...button(action, 550)]],
    [list, [...header, label(list, 60, 145), rect(700, 135, 220, 48),
      ...repeat(3 + index % 2, i => {
        const y = 210 + i * 110;
        return [oval(65, y, 60, 60), label(item + ' ' + (i + 1), 160, y + 10),
          label(detail, 600, y + 10), rect(870, y + 12, 35, 35), line(60, y + 85, 860, 0)];
      })]],
    [action, [...header, oval(445, 140, 110, 110), line(470, 195, 20, 22), line(490, 217, 43, -47),
      label(action, 360, 275, 320), rect(210, 335, 580, 155), label(item, 250, 360),
      label(detail, 530, 360), line(240, 405, 520, 0), label(list, 250, 435), ...button('Selesai', 550)]],
  ].map(([name, objects]) => ({
    app: 'Figma', name: brand + ' / ' + name,
    objects: objects.map(o => o.tool === 'Oval' ? { ...o, tool: 'Ellipse' } : o),
  }));
}

// Backgrounds leave the lower centre free for the foreground subject.
export const scenes = [
  ['desa', [oval(80, 60, 95, 95), triangle(480, 115, 310, 245), triangle(650, 75, 320, 285),
    rect(70, 240, 200, 150), triangle(45, 125, 250, 115), rect(142, 305, 52, 85), line(25, 390, 950, 0)]],
  ['kota', [line(15, 380, 965, 0), ...repeat(4, i => {
    const x = 45 + 235 * i, y = 65 + (i % 3) * 65;
    return [rect(x, y, 185, 380 - y), rect(x + 25, y + 30, 45, 50), rect(x + 105, y + 30, 45, 50)];
  })]],
  ['hutan', [oval(430, 55, 115, 115), line(20, 380, 950, 0),
    ...repeat(4, i => [rect(110 + 240 * i, 260, 36, 120), triangle(42 + 240 * i, 100, 172, 185)])]],
  ['pantai', [oval(705, 55, 125, 125), line(25, 235, 940, 0), line(25, 355, 940, 0),
    line(195, 80, 0, 205), triangle(200, 105, 150, 125), line(95, 285, 300, 0),
    line(95, 285, 60, 55), line(395, 285, -60, 55), line(155, 340, 180, 0)]],
  ['taman', [line(20, 390, 955, 0), ...repeat(3, i => [
    line(180 + i * 315, 200, 0, 190), oval(110 + i * 315, 65, 140, 145), oval(181 + i * 315, 260, 65, 35)])]],
  ['malam', [oval(710, 60, 160, 160), oval(680, 45, 160, 160),
    ...repeat(7, i => ({ tool: 'Five-point star', x: 60 + i * 91, y: 40 + (i * 83) % 235, w: 45, h: 45 }))]],
  ['stasiun', [rect(40, 80, 920, 80), rect(90, 160, 35, 235), rect(875, 160, 35, 235),
    oval(430, 185, 120, 120), line(490, 245, 0, -40), line(490, 245, 35, 0), line(15, 395, 970, 0)]],
  ['sekolah', [rect(155, 155, 690, 225), triangle(125, 40, 750, 115), rect(440, 245, 120, 135),
    ...repeat(4, i => rect(195 + i * 120 + (i > 1 ? 175 : 0), 210, 75, 90)), line(20, 380, 955, 0)]],
  ['pegunungan', [triangle(25, 65, 420, 320), triangle(275, 38, 475, 347), triangle(630, 125, 340, 260),
    line(153, 190, 164, 0), line(422, 170, 180, 0), oval(760, 40, 80, 80), line(15, 385, 970, 0)]],
  ['arena', [rect(100, 55, 800, 310), line(500, 55, 0, 310), oval(422, 132, 156, 156),
    rect(100, 127, 110, 165), rect(790, 127, 110, 165), rect(56, 155, 44, 110), rect(900, 155, 44, 110)]],
];
const subjects = [
  ['Sepeda', [oval(250, 490, 155, 155), oval(590, 490, 155, 155), line(328, 567, 142, 0),
    line(470, 567, -60, -130), line(410, 437, -82, 130), line(470, 567, 130, -125),
    line(600, 442, 67, 125), line(410, 437, 190, 5), line(565, 418, 55, 0)]],
  ['Mobil', [rect(245, 510, 510, 95), rect(350, 425, 285, 85), line(495, 425, 0, 85),
    oval(310, 565, 95, 95), oval(590, 565, 95, 95), rect(705, 530, 50, 30)]],
  ['Robot', [rect(427, 430, 146, 84), line(500, 430, 0, -30), oval(450, 450, 25, 25), oval(525, 450, 25, 25),
    rect(410, 514, 180, 96), line(410, 530, -90, 45), line(590, 530, 90, 45),
    rect(430, 610, 35, 60), rect(535, 610, 35, 60)]],
  ['Kucing', [triangle(385, 410, 80, 90), triangle(535, 410, 80, 90), oval(370, 455, 260, 195),
    oval(420, 505, 35, 35), oval(545, 505, 35, 35), triangle(480, 555, 40, 30),
    line(465, 570, -145, -20), line(535, 570, 145, -20), line(465, 590, -145, 20), line(535, 590, 145, 20)]],
  ['Kios', [rect(305, 480, 390, 170), triangle(265, 400, 470, 80), rect(345, 510, 310, 75),
    line(305, 595, 390, 0), oval(375, 525, 45, 45), oval(470, 525, 45, 45), oval(565, 525, 45, 45)]],
];

export const projects = [
  ...products.flatMap(screens),
  ...scenes.flatMap(([scene, background]) => subjects.map(([subject, foreground]) => ({
    app: 'Paint', name: subject + ' di ' + scene, objects: [...background, ...foreground],
  }))),
];
