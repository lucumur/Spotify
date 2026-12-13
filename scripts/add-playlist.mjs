// Agrega (o vuelve a importar) una edición de playlist a songs.json sin regenerar las existentes.
//
//   node scripts/add-playlist.mjs <fuente.json> --name "Diciembre 12 2026 HITS" \
//     --spotify-id 4WjHzd8Zi7qJusnZCdr2NQ --captured-on 2026-12-13 [--total 112]
//
// La fuente sigue el formato de playlist-source.json: [{ position, title, artist, album, saved }].
// Las canciones ya presentes en la red (mismo título base y artista principal) reciben una
// membresía adicional; las nuevas se crean con metadatos pendientes para enrich.
import { readFile, writeFile } from 'node:fs/promises';

const args = process.argv.slice(2);
const sourcePath = args[0];
const option = name => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? null : args[index + 1];
};
const name = option('name');
const spotifyId = option('spotify-id');
const capturedOn = option('captured-on');
const declaredTotal = option('total');
if (!sourcePath || !name || !spotifyId || !capturedOn) {
  console.error('Uso: node scripts/add-playlist.mjs <fuente.json> --name <nombre> --spotify-id <id> --captured-on <AAAA-MM-DD> [--total <n>]');
  process.exit(1);
}

const RANKED_SONGS = 50;
const songsUrl = new URL('../songs.json', import.meta.url);
const data = JSON.parse(await readFile(songsUrl, 'utf8'));
const source = JSON.parse(await readFile(sourcePath, 'utf8'));

const normalize = value => String(value || '')
  .normalize('NFD')
  .replace(/[̀-ͯ]/g, '')
  .replace(/[^a-zA-Z0-9]+/g, ' ')
  .trim()
  .toLowerCase();
const keyFor = (title, artist) => `${normalize(String(title).split(' - ')[0])}|${normalize(String(artist).split(',')[0])}`;

function rankCategoriesFor(position) {
  const categories = [];
  if (position <= 50) categories.push('50.1');
  if (position <= 10) categories.push('10.1');
  if (position <= 3) categories.push('A.1');
  return categories;
}

// Migración: el formato original guardaba una sola playlist en `playlist`.
if (!data.playlists) {
  const legacy = data.playlist;
  data.playlists = [legacy];
  delete data.playlist;
  data.songs.forEach(song => {
    song.playlistMemberships = song.playlistMemberships.map(membership => ({
      ...membership,
      position: song.playlistPosition,
      chartRank: song.chartRank,
      rankCategories: song.rankCategories
    }));
  });
}

// Reimportar la misma playlist reemplaza su membresía en lugar de duplicarla.
data.songs.forEach(song => {
  song.playlistMemberships = song.playlistMemberships.filter(membership => membership.spotifyId !== spotifyId);
});
data.songs = data.songs.filter(song => song.playlistMemberships.length > 0);
data.playlists = data.playlists.filter(playlist => playlist.spotifyId !== spotifyId);

const byKey = new Map(data.songs.map(song => [keyFor(song.title, song.artist), song]));
const byOriginalKey = new Map();
const originalSource = JSON.parse(await readFile(new URL('../playlist-source.json', import.meta.url), 'utf8'));
originalSource.forEach(entry => {
  const song = data.songs.find(item => item.id === `track-${String(entry.position).padStart(3, '0')}`);
  if (song) byOriginalKey.set(keyFor(entry.title, entry.artist), song);
});

let nextId = Math.max(...data.songs.map(song => Number(song.id.replace('track-', '')))) + 1;
let matched = 0;
let created = 0;

for (const entry of source) {
  const key = keyFor(entry.title, entry.artist);
  const membership = {
    name,
    spotifyId,
    position: entry.position,
    chartRank: entry.position <= RANKED_SONGS ? entry.position : null,
    rankCategories: rankCategoriesFor(entry.position),
    addedRelative: null
  };
  const existing = byKey.get(key) || byOriginalKey.get(key);
  if (existing) {
    existing.playlistMemberships.push(membership);
    if (existing.savedToLikes == null && entry.saved != null) {
      existing.savedToLikes = entry.saved;
      existing.fresh = !entry.saved;
    }
    matched += 1;
    continue;
  }
  const song = {
    album: entry.album || null,
    appleUrl: null,
    artist: entry.artist,
    artwork: null,
    chartRank: membership.chartRank,
    duration: entry.duration || null,
    explicit: entry.explicit ?? null,
    fresh: entry.saved == null ? null : !entry.saved,
    genre: null,
    id: `track-${String(nextId++).padStart(3, '0')}`,
    likedAt: null,
    lyricsUrl: null,
    metadata: { confidence: null, source: 'Reproductor embebido de Spotify', verified: false },
    notes: '',
    playlistMemberships: [membership],
    playlistPosition: entry.position,
    rankCategories: membership.rankCategories,
    releaseDate: null,
    releaseMonthYear: null,
    savedToLikes: entry.saved ?? null,
    spotifyUrl: `https://open.spotify.com/search/${encodeURIComponent(`${entry.title} ${entry.artist.split(',')[0]}`)}`,
    subjectiveLinks: [],
    title: entry.title
  };
  data.songs.push(song);
  byKey.set(key, song);
  created += 1;
}

// Los campos de primer nivel reflejan el mejor puesto de la canción entre todas sus playlists.
data.songs.forEach(song => {
  const best = song.playlistMemberships.reduce((a, b) => (b.position < a.position ? b : a));
  song.playlistPosition = best.position;
  song.chartRank = best.chartRank;
  song.rankCategories = best.rankCategories;
  delete song.networkPhysics;
});

const template = data.playlists[0];
data.playlists.push({
  capturedOn,
  name,
  rankedSongs: RANKED_SONGS,
  spotifyId,
  spotifyUrl: `https://open.spotify.com/playlist/${spotifyId}`,
  totalSongs: declaredTotal ? Number(declaredTotal) : source.length,
  transcribedSongs: source.length,
  networkPhysics: template.networkPhysics
});
data.playlists.sort((a, b) => a.capturedOn.localeCompare(b.capturedOn));

await writeFile(songsUrl, `${JSON.stringify(data, null, 2)}\n`);
console.log(`${name}: ${matched} canciones ya estaban en la red, ${created} nuevas. Total de nodos: ${data.songs.length}.`);
