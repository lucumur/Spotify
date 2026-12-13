const COLORS = {
  song: '#d9d8d3',
  a: '#f4be54',
  ten: '#9d82ff',
  fifty: '#56dfe6',
  unranked: '#6f7279',
  fresh: '#ff6f7d',
  saved: '#b8ff3d',
  release: '#f4be54',
  album: '#9d82ff',
  artist: '#56dfe6',
  genre: '#ff6f7d',
  playlist: '#56dfe6',
  ranking: '#f4be54',
  sibling: '#ff6f7d',
  cousin: '#9d82ff',
  child: '#56dfe6'
};

const state = {
  data: null,
  view: 'intrinsic',
  filter: 'Todos',
  query: '',
  selectedId: null,
  playlistExpanded: false,
  activePlaylistId: null,
  hubs: [],
  transform: { x: 0, y: 0, scale: 1 },
  panning: null
};

const els = {
  svg: document.querySelector('#graph'),
  viewport: document.querySelector('#viewport'),
  rings: document.querySelector('#rankRings'),
  playlistLinks: document.querySelector('#playlistLinks'),
  links: document.querySelector('#links'),
  attributes: document.querySelector('#attributeNodes'),
  songs: document.querySelector('#songNodes'),
  filters: document.querySelector('#filters'),
  count: document.querySelector('#resultCount'),
  search: document.querySelector('#search'),
  network: document.querySelector('#network'),
  details: document.querySelector('#details'),
  detailsTemplate: document.querySelector('#detailsTemplate'),
  empty: document.querySelector('#emptyState'),
  legend: document.querySelector('#legend'),
  instruction: document.querySelector('#instruction'),
  playlistName: document.querySelector('#playlistName'),
  playlistNode: document.querySelector('#playlistNode'),
  playlistFocus: document.querySelector('#playlistFocus')
};

const normalize = text => String(text || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase();

const svgElement = (tag, attrs = {}) => {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  Object.entries(attrs).forEach(([key, value]) => element.setAttribute(key, value));
  return element;
};

const truncate = (text, length = 28) => text.length > length ? `${text.slice(0, length - 1)}…` : text;

async function init() {
  try {
    const response = await fetch('songs.json');
    if (!response.ok) throw new Error(`No se pudieron cargar los datos (${response.status})`);
    state.data = normalizeData(await response.json());
    state.activePlaylistId = state.data.playlists[state.data.playlists.length - 1].spotifyId;
    els.playlistName.textContent = activePlaylist().name;
    layoutSongs();
    bindControls();
    renderFilters();
    renderLegend();
    renderGraph();
    resetView(false);
  } catch (error) {
    els.empty.hidden = false;
    els.empty.querySelector('strong').textContent = 'No se pudo abrir la red';
    els.empty.querySelector('span').textContent = error.message;
  }
}

// Admite el formato original (una sola `playlist`) y el de varias ediciones (`playlists`).
function normalizeData(data) {
  if (!data.playlists) {
    data.playlists = [data.playlist];
    data.songs.forEach(song => {
      song.playlistMemberships = song.playlistMemberships.map(membership => ({
        ...membership,
        position: song.playlistPosition,
        chartRank: song.chartRank,
        rankCategories: song.rankCategories
      }));
    });
  }
  return data;
}

const activePlaylist = () => state.data.playlists.find(playlist => playlist.spotifyId === state.activePlaylistId);
const membershipIn = (song, playlistId) => song.playlistMemberships.find(membership => membership.spotifyId === playlistId);
const songsIn = playlistId => state.data.songs.filter(song => membershipIn(song, playlistId));
const shortPlaylistName = playlist => {
  const [month, day] = playlist.name.split(' ');
  return `${month.slice(0, 3).toUpperCase()} ${day || ''}`.trim();
};

function bindControls() {
  els.playlistFocus.addEventListener('click', () => selectPlaylist(state.activePlaylistId));

  document.querySelectorAll('.view-tab').forEach(button => {
    button.addEventListener('click', () => {
      state.view = button.dataset.view;
      state.filter = 'Todos';
      document.querySelectorAll('.view-tab').forEach(tab => tab.classList.toggle('active', tab === button));
      renderFilters();
      renderLegend();
      renderGraph();
    });
  });

  let searchTimer;
  els.search.addEventListener('input', event => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.query = normalize(event.target.value.trim());
      updateVisibility();
    }, 90);
  });

  document.querySelector('#resetView').addEventListener('click', () => resetView());
  document.querySelector('#zoomIn').addEventListener('click', () => zoomBy(1.2));
  document.querySelector('#zoomOut').addEventListener('click', () => zoomBy(.82));

  els.svg.addEventListener('wheel', event => {
    event.preventDefault();
    const rect = els.svg.getBoundingClientRect();
    zoomBy(event.deltaY < 0 ? 1.1 : .9, event.clientX - rect.left, event.clientY - rect.top);
  }, { passive: false });

  els.svg.addEventListener('pointerdown', event => {
    if (event.target.closest?.('.song-node, .playlist-node')) return;
    state.panning = {
      startX: event.clientX,
      startY: event.clientY,
      x: state.transform.x,
      y: state.transform.y
    };
    els.svg.classList.add('panning');
  });

  window.addEventListener('pointermove', event => {
    if (!state.panning) return;
    state.transform.x = state.panning.x + event.clientX - state.panning.startX;
    state.transform.y = state.panning.y + event.clientY - state.panning.startY;
    applyTransform();
  });

  window.addEventListener('pointerup', () => {
    state.panning = null;
    els.svg.classList.remove('panning');
  });

  window.addEventListener('resize', () => resetView(false));
}

function tierFor(song) {
  if (song.rankCategories.includes('A.1')) return { key: 'a', color: COLORS.a };
  if (song.rankCategories.includes('10.1')) return { key: 'ten', color: COLORS.ten };
  if (song.rankCategories.includes('50.1')) return { key: 'fifty', color: COLORS.fifty };
  return { key: 'unranked', color: COLORS.unranked };
}

const PHYSICS_BANDS = [
  {
    "key": "top3",
    "label": "TOP 3",
    "attraction": 4,
    "radius": 82
  },
  {
    "key": "top10",
    "label": "TOP 10",
    "attraction": 3,
    "radius": 145
  },
  {
    "key": "top25",
    "label": "TOP 25",
    "attraction": 2,
    "radius": 215
  },
  {
    "key": "top50",
    "label": "TOP 50",
    "attraction": 1,
    "radius": 295
  },
  {
    "key": "nofresh",
    "label": "NO FRESH",
    "attraction": 0.5,
    "radius": 390
  },
  {
    "key": "fresh",
    "label": "FRESH",
    "attraction": 0.25,
    "radius": 485
  }
];

function bandForPosition(position, song) {
  if (position <= 3) return PHYSICS_BANDS[0];
  if (position <= 10) return PHYSICS_BANDS[1];
  if (position <= 25) return PHYSICS_BANDS[2];
  if (position <= 50) return PHYSICS_BANDS[3];
  return song.fresh === true ? PHYSICS_BANDS[5] : PHYSICS_BANDS[4];
}

// Física de la canción en su mejor puesto; `membership` la calcula para una playlist concreta.
function physicsFor(song, membership = null) {
  return bandForPosition(membership ? membership.position : song.playlistPosition, song);
}

const HUB_SPACING = 1080;

// Cada edición es un nodo central. Las canciones exclusivas orbitan su lado exterior;
// las compartidas quedan entre ambos nodos, desplazadas hacia donde su atracción es mayor.
function layoutSongs() {
  const playlists = state.data.playlists;
  state.hubs = playlists.map((playlist, index) => ({
    playlist,
    x: (index - (playlists.length - 1) / 2) * HUB_SPACING,
    y: 0
  }));
  const single = playlists.length === 1;
  const anchors = new Map(state.data.songs.map(song => [song.id, []]));

  state.hubs.forEach((hub, hubIndex) => {
    const outward = hubIndex === 0 ? Math.PI : hubIndex === state.hubs.length - 1 ? 0 : -Math.PI / 2;
    const members = songsIn(hub.playlist.spotifyId);
    PHYSICS_BANDS.forEach((band, bandIndex) => {
      const inBand = members.filter(song => physicsFor(song, membershipIn(song, hub.playlist.spotifyId)).key === band.key);
      const groups = single
        ? [[inBand, -Math.PI / 2, Math.PI * 2, false]]
        : [
          [inBand.filter(song => song.playlistMemberships.length === 1), outward - Math.PI * .72, Math.PI * 1.44, true],
          [inBand.filter(song => song.playlistMemberships.length > 1), outward + Math.PI - Math.PI * .3, Math.PI * .6, true]
        ];
      groups.forEach(([songs, start, span, closed]) => {
        songs.forEach((song, index) => {
          const step = closed ? (index + .5) / songs.length : index / songs.length;
          const angle = start + step * span + (single ? bandIndex * 0.11 : 0);
          anchors.get(song.id).push({
            x: hub.x + Math.cos(angle) * band.radius,
            y: hub.y + Math.sin(angle) * band.radius,
            weight: band.attraction
          });
        });
      });
    });
  });

  state.data.songs.forEach(song => {
    const points = anchors.get(song.id);
    const total = points.reduce((sum, point) => sum + point.weight, 0);
    song.x = points.reduce((sum, point) => sum + point.x * point.weight, 0) / total;
    song.y = points.reduce((sum, point) => sum + point.y * point.weight, 0) / total;
    const band = physicsFor(song);
    song.networkPhysics = {
      playlistAttraction: band.attraction,
      buoyancyBand: band.label,
      targetRadius: band.radius
    };
  });
}

function filterOptions() {
  if (state.view === 'account') {
    const shared = state.data.playlists.length > 1 ? ['Compartidas'] : [];
    return ['Todos', 'A.1', '10.1', '50.1', 'Fresh', 'En Likes', ...shared];
  }
  if (state.view === 'subjective') return ['Todos', 'Hermano', 'Primo', 'Hijo', 'Sin relación'];
  const genres = [...new Set(state.data.songs.map(song => song.genre).filter(Boolean))];
  const common = genres
    .map(genre => ({ genre, count: state.data.songs.filter(song => song.genre === genre).length }))
    .sort((a, b) => b.count - a.count || a.genre.localeCompare(b.genre))
    .slice(0, 5)
    .map(item => item.genre);
  return ['Todos', 'Verificadas', 'Fecha pendiente', ...common];
}

function renderFilters() {
  els.filters.replaceChildren();
  filterOptions().forEach(option => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `filter-button${state.filter === option ? ' active' : ''}`;
    button.textContent = option;
    button.addEventListener('click', () => {
      state.filter = option;
      [...els.filters.children].forEach(item => item.classList.toggle('active', item === button));
      updateVisibility();
    });
    els.filters.append(button);
  });
}

function renderLegend() {
  const definitions = state.view === 'intrinsic'
    ? [['Lanzamiento', COLORS.release], ['Álbum', COLORS.album], ['Artista', COLORS.artist], ['Género', COLORS.genre]]
    : state.view === 'account'
      ? [['En Likes', COLORS.saved], ['Fresh', COLORS.fresh, 'transparent'], ['Playlist', COLORS.playlist], ['Ranking', COLORS.ranking]]
      : [['Hermano', COLORS.sibling], ['Primo', COLORS.cousin], ['Hijo', COLORS.child]];

  definitions.unshift(['Playlist', COLORS.saved]);
  els.legend.replaceChildren();
  definitions.forEach(([label, color, fill]) => {
    const item = document.createElement('span');
    item.className = 'legend-item';
    item.style.setProperty('--legend-color', color);
    item.style.setProperty('--legend-fill', fill || color);
    item.innerHTML = `<i></i>${label}`;
    els.legend.append(item);
  });
}

function renderGraph() {
  els.rings.replaceChildren();
  els.playlistLinks.replaceChildren();
  els.playlistNode.replaceChildren();
  els.links.replaceChildren();
  els.attributes.replaceChildren();
  els.songs.replaceChildren();

  state.hubs.forEach(hub => {
    PHYSICS_BANDS.forEach(band => {
      els.rings.append(svgElement('circle', { class: `rank-ring physics-${band.key}`, cx: hub.x, cy: hub.y, r: band.radius }));
      const text = svgElement('text', { class: 'rank-ring-label', x: hub.x + 7, y: hub.y - band.radius + 13 });
      text.textContent = `${band.label} · ATRACCIÓN ${band.attraction}`;
      els.rings.append(text);
    });
  });

  state.hubs.forEach(renderPlaylistNode);

  state.data.songs.forEach(song => {
    const tier = tierFor(song);
    const physics = physicsFor(song);
    const group = svgElement('g', {
      class: `song-node ${tier.key} physics-${physics.key} ${song.fresh ? 'fresh' : 'saved'} ${song.playlistPosition <= 3 ? 'priority' : ''} ${state.selectedId === song.id ? 'selected' : ''} ${state.selectedId && state.selectedId !== song.id ? 'dimmed' : ''}`,
      transform: `translate(${song.x} ${song.y})`,
      tabindex: '0',
      role: 'button',
      'aria-label': `${song.title}, ${song.artist}`,
      'data-id': song.id,
      'data-attraction': physics.attraction
    });
    if (song.playlistMemberships.length > 1) group.classList.add('shared');
    group.style.setProperty('--node-color', song.fresh ? COLORS.fresh : tier.color);
    const radius = 5 + Math.min(4, physics.attraction);
    group.append(
      svgElement('circle', { class: 'node-hit', r: 15 }),
      svgElement('circle', { class: 'node-halo', r: radius + 5 }),
      svgElement('circle', {
        class: 'node-core',
        r: radius,
        fill: song.fresh ? 'transparent' : tier.color
      })
    );
    const text = svgElement('text', { x: radius + 7, y: 3 });
    text.textContent = `${song.chartRank ? `#${song.chartRank} · ` : ''}${truncate(song.title, 23)}`;
    group.append(text);
    group.addEventListener('click', event => {
      event.stopPropagation();
      selectSong(song.id);
    });
    group.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        selectSong(song.id);
      }
    });
    song.element = group;
    els.songs.append(group);
  });

  updateVisibility();
  if (state.selectedId) renderAttributes(state.data.songs.find(song => song.id === state.selectedId));
  if (state.playlistExpanded) renderPlaylistLinks();
}

function matchesCurrentFilter(song) {
  const searchable = normalize(`${song.title} ${song.artist} ${song.album} ${song.genre}`);
  if (state.query && !searchable.includes(state.query)) return false;
  if (state.filter === 'Todos') return true;

  if (state.view === 'account') {
    if (['A.1', '10.1', '50.1'].includes(state.filter)) return song.rankCategories.includes(state.filter);
    if (state.filter === 'Fresh') return song.fresh;
    if (state.filter === 'En Likes') return song.savedToLikes === true;
    if (state.filter === 'Compartidas') return song.playlistMemberships.length > 1;
  }

  if (state.view === 'intrinsic') {
    if (state.filter === 'Verificadas') return song.metadata.verified;
    if (state.filter === 'Fecha pendiente') return !song.releaseDate;
    return song.genre === state.filter;
  }

  if (state.view === 'subjective') {
    if (state.filter === 'Sin relación') return song.subjectiveLinks.length === 0;
    const type = { Hermano: 'sibling', Primo: 'cousin', Hijo: 'child' }[state.filter];
    return song.subjectiveLinks.some(link => link.type === type);
  }
  return true;
}

function updateVisibility() {
  if (!state.data) return;
  const visible = state.data.songs.filter(matchesCurrentFilter);
  const visibleIds = new Set(visible.map(song => song.id));
  state.data.songs.forEach(song => song.element?.classList.toggle('filtered', !visibleIds.has(song.id)));
  els.count.textContent = `${visible.length} de ${state.data.songs.length}`;
  els.empty.hidden = visible.length > 0;

  if (state.playlistExpanded) renderPlaylistLinks(visible);

  if (state.selectedId && !visibleIds.has(state.selectedId)) {
    state.selectedId = null;
    els.attributes.replaceChildren();
    els.links.replaceChildren();
    showEmptyDetails();
  }
}

function renderPlaylistNode(hub) {
  const { playlist } = hub;
  const total = songsIn(playlist.spotifyId).length;
  const active = state.playlistExpanded && state.activePlaylistId === playlist.spotifyId;
  const group = svgElement('g', {
    class: `playlist-node${active ? ' active' : ''}`,
    transform: `translate(${hub.x} ${hub.y})`,
    tabindex: '0',
    role: 'button',
    'data-playlist': playlist.spotifyId,
    'aria-label': `Playlist ${playlist.name}: mostrar enlaces a ${total} canciones`
  });
  group.append(
    svgElement('circle', { class: 'playlist-pulse', r: 45 }),
    svgElement('circle', { class: 'playlist-core', r: 35 })
  );
  const label = svgElement('text', { class: 'playlist-title', y: -4 });
  label.textContent = state.hubs.length > 1 ? shortPlaylistName(playlist) : 'PLAYLIST';
  const count = svgElement('text', { class: 'playlist-count', y: 12 });
  count.textContent = `${total} CANCIONES`;
  group.append(label, count);
  group.addEventListener('click', event => {
    event.stopPropagation();
    selectPlaylist(playlist.spotifyId);
  });
  group.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      selectPlaylist(playlist.spotifyId);
    }
  });
  els.playlistNode.append(group);
}

function renderPlaylistLinks(songs = state.data.songs.filter(matchesCurrentFilter)) {
  els.playlistLinks.replaceChildren();
  if (!state.playlistExpanded) return;
  const hub = state.hubs.find(item => item.playlist.spotifyId === state.activePlaylistId);
  songs.forEach(song => {
    const membership = membershipIn(song, state.activePlaylistId);
    if (!membership) return;
    const line = svgElement('line', {
      class: 'playlist-link',
      x1: hub.x,
      y1: hub.y,
      x2: song.x,
      y2: song.y
    });
    const physics = physicsFor(song, membership);
    line.style.setProperty('--playlist-link-color', song.fresh ? COLORS.fresh : tierFor(song).color);
    line.style.setProperty('--playlist-link-weight', `${0.55 + physics.attraction * 0.7}px`);
    line.style.setProperty('--playlist-link-opacity', Math.min(.48, .14 + physics.attraction * .075));
    line.dataset.attraction = physics.attraction;
    els.playlistLinks.append(line);
  });
}

function selectPlaylist(playlistId = state.activePlaylistId) {
  state.selectedId = null;
  state.playlistExpanded = true;
  state.activePlaylistId = playlistId;
  els.playlistName.textContent = activePlaylist().name;
  state.data.songs.forEach(song => {
    song.element?.classList.remove('selected', 'dimmed');
  });
  els.links.replaceChildren();
  els.attributes.replaceChildren();
  els.instruction.hidden = true;
  els.playlistFocus.setAttribute('aria-pressed', 'true');
  els.playlistNode.querySelectorAll('.playlist-node').forEach(node => {
    node.classList.toggle('active', node.dataset.playlist === playlistId);
  });
  renderPlaylistLinks();
  renderPlaylistDetails();
  resetView();
}

function renderPlaylistDetails() {
  const playlist = activePlaylist();
  const songs = songsIn(playlist.spotifyId);
  const top50 = songs.filter(song => membershipIn(song, playlist.spotifyId).rankCategories.includes('50.1')).length;
  const fresh = songs.filter(song => song.fresh === true).length;
  const liked = songs.filter(song => song.savedToLikes === true).length;
  const pendingLikes = songs.filter(song => song.savedToLikes == null).length;
  const shared = songs.filter(song => song.playlistMemberships.length > 1).length;
  const others = state.data.playlists.filter(item => item.spotifyId !== playlist.spotifyId).map(item => item.name);
  const sharedNote = others.length
    ? ` ${shared} también aparecen en ${others.join(' y ')}.`
    : '';
  const transcriptionNote = playlist.transcribedSongs && playlist.transcribedSongs < playlist.totalSongs
    ? ` Transcritas ${playlist.transcribedSongs} de ${playlist.totalSongs}.`
    : '';
  const likesNote = pendingLikes ? ` Estado de Likes por confirmar en ${pendingLikes}.` : '';
  const physicsRows = PHYSICS_BANDS.map(band => `
    <li><span>${band.label}</span><strong>${band.attraction}</strong><small>radio ${band.radius}</small></li>`).join('');
  els.details.innerHTML = `
    <article class="playlist-details">
      <p class="eyebrow">PLAYLIST ACTIVA</p>
      <h2>${playlist.name}</h2>
      <p class="playlist-summary">Nodo central conectado directamente con las ${songs.length} canciones de esta edición.${sharedNote}${transcriptionNote}${likesNote}</p>
      <div class="playlist-stat-grid">
        <div><strong>${songs.length}</strong><span>Canciones</span></div>
        <div><strong>${top50}</strong><span>Top 50</span></div>
        <div><strong>${fresh}</strong><span>Fresh</span></div>
        <div><strong>${liked}</strong><span>En Likes</span></div>
      </div>
      <a class="spotify-button" href="${playlist.spotifyUrl}" target="_blank" rel="noreferrer">Abrir playlist en Spotify</a>
      <section class="detail-section playlist-network-note">
        <div class="section-title"><h3>Peso de arrastre y buoyancy</h3><span>FÍSICA</span></div>
        <ul class="physics-scale">${physicsRows}</ul>
        <p>Mayor atracción: enlace más pesado y nodo más próximo. Menor atracción: mayor buoyancy radial.</p>
      </section>
    </article>`;
  els.details.scrollTop = 0;
}

function selectSong(id) {
  state.playlistExpanded = false;
  els.playlistLinks.replaceChildren();
  els.playlistNode.querySelectorAll('.playlist-node').forEach(node => node.classList.remove('active'));
  els.playlistFocus.setAttribute('aria-pressed', 'false');
  state.selectedId = id;
  const song = state.data.songs.find(item => item.id === id);
  state.data.songs.forEach(item => {
    item.element?.classList.toggle('selected', item.id === id);
    item.element?.classList.toggle('dimmed', item.id !== id);
  });
  els.instruction.hidden = true;
  renderAttributes(song);
  renderDetails(song);
  focusOnSong(song);
}

function attributesFor(song) {
  if (state.view === 'intrinsic') {
    return [
      { type: 'LANZAMIENTO', value: formatMonthYear(song.releaseDate), color: COLORS.release, pending: !song.releaseDate },
      { type: 'ÁLBUM', value: song.album || 'Pendiente', color: COLORS.album, pending: !song.album },
      { type: 'ARTISTA', value: song.artist || 'Pendiente', color: COLORS.artist, pending: !song.artist },
      { type: 'GÉNERO', value: song.genre || 'Pendiente', color: COLORS.genre, pending: !song.genre }
    ];
  }
  if (state.view === 'account') {
    const ranking = song.rankCategories.length
      ? `${song.chartRank ? `#${song.chartRank} · ` : ''}${song.rankCategories.join(' · ')}`
      : 'Sin orden definido';
    return [
      {
        type: song.fresh ? 'FRESH' : 'LIKES',
        value: song.fresh ? 'Aún no ingresada' : song.savedToLikes == null ? 'Por confirmar' : song.likedAt || 'Fecha pendiente',
        color: song.fresh ? COLORS.fresh : COLORS.saved,
        pending: !song.fresh && !song.likedAt
      },
      {
        type: 'PLAYLIST',
        value: song.playlistMemberships.length > 1
          ? `${song.playlistMemberships.length} playlists`
          : truncate(song.playlistMemberships[0].name, 30),
        color: COLORS.playlist
      },
      {
        type: 'RANKING',
        value: ranking,
        color: COLORS.ranking
      }
    ];
  }
  return [
    { type: 'HERMANO', value: 'Sin definir', color: COLORS.sibling, pending: true },
    { type: 'PRIMO', value: 'Sin definir', color: COLORS.cousin, pending: true },
    { type: 'HIJO', value: 'Sin definir', color: COLORS.child, pending: true }
  ];
}

function renderAttributes(song) {
  els.links.replaceChildren();
  els.attributes.replaceChildren();
  const attributes = attributesFor(song);
  const radius = state.view === 'intrinsic' ? 122 : 112;

  attributes.forEach((attribute, index) => {
    const angle = -Math.PI / 2 + (index / attributes.length) * Math.PI * 2;
    const x = song.x + Math.cos(angle) * radius;
    const y = song.y + Math.sin(angle) * radius;
    const line = svgElement('line', {
      class: 'attribute-link',
      x1: song.x,
      y1: song.y,
      x2: x,
      y2: y
    });
    line.style.setProperty('--link-color', attribute.color);
    els.links.append(line);

    const group = svgElement('g', {
      class: `attribute-node${attribute.pending ? ' placeholder' : ''}`,
      transform: `translate(${x} ${y})`
    });
    group.style.setProperty('--attr-color', attribute.color);
    group.append(svgElement('circle', { r: 34 }));
    const type = svgElement('text', { class: 'attr-type', y: -7 });
    type.textContent = attribute.type;
    const value = svgElement('text', { y: 8 });
    value.textContent = truncate(attribute.value, 22);
    group.append(type, value);
    els.attributes.append(group);
  });
}

function renderDetails(song) {
  const fragment = els.detailsTemplate.content.cloneNode(true);
  const tier = tierFor(song);
  const fallback = fragment.querySelector('.cover-fallback');
  fallback.style.setProperty('--cover-color', song.fresh ? COLORS.fresh : tier.color);
  const image = fragment.querySelector('.song-cover');
  if (song.artwork) {
    image.src = song.artwork;
    image.alt = `Portada de ${song.album}`;
    image.addEventListener('load', () => image.classList.add('loaded'));
  }
  fragment.querySelector('.position-badge').textContent = song.chartRank ? `#${song.chartRank}` : `Nº ${song.playlistPosition}`;
  fragment.querySelector('.song-title').textContent = song.title;
  fragment.querySelector('.song-artist').textContent = song.artist;
  fragment.querySelector('.song-release').textContent = formatDate(song.releaseDate);
  fragment.querySelector('.song-genre').textContent = song.genre || 'Pendiente';
  fragment.querySelector('.song-album').textContent = song.album || 'Pendiente';
  fragment.querySelector('.liked-date').textContent = song.fresh
    ? 'Fresh — aún no ingresada'
    : song.savedToLikes == null
      ? 'Por confirmar'
      : song.likedAt || 'Guardada — fecha pendiente';
  fragment.querySelector('.playlist-membership').textContent = song.playlistMemberships
    .map(membership => `${membership.name} · Nº ${membership.position}${membership.addedRelative ? ` · ${membership.addedRelative}` : ''}`)
    .join(' / ');
  fragment.querySelector('.max-ranking').textContent = song.rankCategories.length
    ? `#${song.chartRank} · ${song.rankCategories.join(' · ')}`
    : 'Sin orden definido';
  const physics = physicsFor(song);
  fragment.querySelector('.physics-attraction').textContent = `${physics.attraction}`;
  fragment.querySelector('.physics-buoyancy').textContent = `${physics.label} · radio ${physics.radius}`;

  const status = fragment.querySelector('.status-row');
  status.append(song.savedToLikes == null && !song.fresh
    ? makeChip('Likes por confirmar', COLORS.saved, true)
    : makeChip(song.fresh ? 'Fresh' : 'En Likes', song.fresh ? COLORS.fresh : COLORS.saved));
  if (song.playlistMemberships.length > 1) {
    status.append(makeChip(`En ${song.playlistMemberships.length} playlists`, COLORS.playlist, true));
  }
  status.append(makeChip(song.metadata.verified ? 'Metadata verificada' : 'Metadata pendiente', tier.color, true));

  const badges = fragment.querySelector('.rank-badges');
  song.rankCategories.forEach(category => {
    const badge = document.createElement('span');
    badge.className = 'rank-badge';
    badge.style.setProperty('--badge-color', category === 'A.1' ? COLORS.a : category === '10.1' ? COLORS.ten : COLORS.fifty);
    badge.textContent = category;
    badges.append(badge);
  });
  if (!song.rankCategories.length) {
    const badge = document.createElement('span');
    badge.className = 'rank-badge';
    badge.style.setProperty('--badge-color', COLORS.unranked);
    badge.textContent = 'SIN ORDEN DEFINIDO';
    badges.append(badge);
  }

  const spotify = fragment.querySelector('.spotify-button');
  spotify.href = song.spotifyUrl;
  spotify.setAttribute('aria-label', `Buscar ${song.title} en Spotify`);
  els.details.replaceChildren(fragment);
  els.details.scrollTop = 0;
}

function makeChip(label, color, outline = false) {
  const chip = document.createElement('span');
  chip.className = `status-chip${outline ? ' outline' : ''}`;
  chip.style.setProperty('--chip-color', color);
  chip.textContent = label;
  return chip;
}

function showEmptyDetails() {
  els.details.innerHTML = `
    <div class="details-empty">
      <div class="empty-orbit" aria-hidden="true"><span></span></div>
      <p class="eyebrow">FICHA DE CANCIÓN</p>
      <h2>Ninguna selección</h2>
      <p>Selecciona un nodo para consultar su información, estado dentro de tu cuenta y relaciones personales.</p>
    </div>`;
}

function formatDate(date) {
  if (!date) return 'Pendiente';
  return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00Z`));
}

function formatMonthYear(date) {
  if (!date) return 'Pendiente';
  return new Intl.DateTimeFormat('es-MX', { month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00Z`));
}

function focusOnSong(song) {
  const width = els.network.clientWidth;
  const height = els.network.clientHeight;
  const scale = Math.max(.85, state.transform.scale);
  state.transform = {
    x: width / 2 - song.x * scale,
    y: height / 2 - song.y * scale,
    scale
  };
  els.viewport.style.transition = 'transform 240ms ease';
  applyTransform();
  setTimeout(() => { els.viewport.style.transition = 'none'; }, 250);
}

function resetView(animate = true) {
  const width = els.network.clientWidth;
  const height = els.network.clientHeight;
  const outer = PHYSICS_BANDS[PHYSICS_BANDS.length - 1].radius + 25;
  const spanX = (state.hubs.length - 1) * HUB_SPACING + outer * 2;
  const fit = Math.min((width - 60) / spanX, (height - 60) / (outer * 2));
  const scale = Math.min(.96, Math.max(state.hubs.length > 1 ? .3 : .56, fit));
  state.transform = { x: width / 2, y: height / 2, scale };
  els.viewport.style.transition = animate ? 'transform 240ms ease' : 'none';
  applyTransform();
  if (animate) setTimeout(() => { els.viewport.style.transition = 'none'; }, 250);
}

function zoomBy(factor, centerX = els.network.clientWidth / 2, centerY = els.network.clientHeight / 2) {
  const oldScale = state.transform.scale;
  const newScale = Math.max(state.hubs.length > 1 ? .25 : .42, Math.min(2.4, oldScale * factor));
  state.transform.x = centerX - ((centerX - state.transform.x) / oldScale) * newScale;
  state.transform.y = centerY - ((centerY - state.transform.y) / oldScale) * newScale;
  state.transform.scale = newScale;
  applyTransform();
}

function applyTransform() {
  const { x, y, scale } = state.transform;
  els.viewport.setAttribute('transform', `translate(${x} ${y}) scale(${scale})`);
}

init();
