/* Original cover art for the sample catalogue, one colour world per book. Titles are set in HTML over the art. */
(function (root) {
  'use strict';

  const repeat = (count, draw) => Array.from({ length: count }, (_, i) => draw(i)).join('');
  const wave = (y, height, fill) => `<path fill="${fill}" d="M0 ${y}c50 ${-height} 100 ${-height} 150 0s100 ${height} 150 0 70 ${-height} 100 0V600H0z"/>`;

  const ART = {
    'salt-road': () => `<rect width="400" height="600" fill="#ecd6a8"/>
      <circle cx="200" cy="318" r="104" fill="#c4532c"/>
      <path fill="#1f6770" d="M0 318h400v282H0z"/>
      ${repeat(7, (i) => `<path fill="#f4ecd8" d="M0 ${330 + i * i * 6}h400v${3 + i * 3}H0z"/>`)}
      <g stroke="#f4ecd8" stroke-width="2.5">${repeat(9, (i) => `<path d="M200 318L${-200 + i * 100} 600"/>`)}</g>
      <g fill="#2a1a10"><circle cx="252" cy="352" r="9"/><path d="M244 362h17l7 46h-9l-6-30-8 30h-9z"/></g>
      <path stroke="#2a1a10" stroke-width="4" d="M222 346l50 56M266 408l22-10"/>`,
    'night-ferry': () => `<rect width="400" height="600" fill="#0e4a58"/>
      <circle cx="292" cy="236" r="54" fill="#f3e3b4"/>
      ${repeat(26, (i) => `<circle cx="${(i * 97) % 400}" cy="${190 + ((i * 53) % 150)}" r="1.8" fill="#f3e3b4"/>`)}
      ${wave(382, 26, '#17808a')}${wave(430, 30, '#0f6670')}
      <path fill="#f2a33a" d="M96 398h208c-24 34-60 44-106 44s-84-12-102-44z"/>
      <path fill="#f3e3b4" d="M150 398c6-40 94-40 100 0z"/><path stroke="#0b2d36" stroke-width="5" d="M272 322l-30 118"/>
      ${wave(472, 24, '#0b4f5a')}${wave(524, 22, '#093d47')}`,
    attar: () => `<rect width="400" height="600" fill="#8c1d3b"/>
      <g transform="translate(200 214)">${repeat(8, (i) => `<ellipse rx="58" ry="116" cy="-62" fill="#d8506b" opacity=".5" transform="rotate(${i * 45})"/>`)}
      ${repeat(6, (i) => `<ellipse rx="38" ry="74" cy="-34" fill="#f0a0ab" opacity=".68" transform="rotate(${i * 60 + 22})"/>`)}
      <circle r="30" fill="#e9c079"/><circle r="13" fill="#8c1d3b"/></g>
      <path fill="none" stroke="#e9c079" stroke-width="3" d="M184 330v26c-26 8-40 22-40 46v18h112v-18c0-24-14-38-40-46v-26z"/>`,
    'tide-table': () => `<rect width="400" height="600" fill="#17274f"/>
      <path fill="#f4c653" d="M232 246L400 150v230z"/><path fill="#f4c653" opacity=".45" d="M168 246L0 176v150z"/>
      <path fill="#f4ecd8" d="M168 262h64l22 228h-108z"/>
      ${repeat(3, (i) => `<path fill="#c23b2c" d="M${162 - i * 6} ${312 + i * 62}h${76 + i * 12}l3 30h${-82 - i * 12}z"/>`)}
      <path fill="#f4ecd8" d="M160 262h80v-8h-80zM176 226h48v28h-48z"/><path fill="#c23b2c" d="M170 226l30-28 30 28z"/>
      ${wave(482, 20, '#24437f')}${wave(522, 22, '#1c3568')}`,
    'monsoon-ledger': () => `<rect width="400" height="600" fill="#8ba696"/>
      ${repeat(17, (i) => `<path stroke="#e4ece3" stroke-width="1.4" d="M0 ${56 + i * 32}h400"/>`)}
      <path stroke="#b0372b" stroke-width="2.5" d="M64 0v600M72 0v600"/>
      <g stroke="#1d3a30" stroke-width="3" stroke-linecap="round">${repeat(60, (i) => {
        const x = (i * 83) % 420;
        const y = (i * 137) % 340;
        return `<path d="M${x} ${y}l-12 34"/>`;
      })}</g>
      <path fill="#1d3a30" d="M96 330c0-66 48-112 112-112s112 46 112 112c-18-16-38-16-56 0-18-16-38-16-56 0-18-16-38-16-56 0-18-16-38-16-56 0z"/>
      <path fill="none" stroke="#1d3a30" stroke-width="7" d="M208 326v76c0 22-30 22-30 0"/>`,
    'small-gods': () => `<rect width="400" height="600" fill="#f3b705"/>
      <path fill="#e2532c" d="M44 336c0-70 40-104 82-104s82 34 82 104v70H44z"/>
      <path fill="#23887c" d="M206 316c40-44 150-40 150 44s-44 108-92 98-98-98-58-142z"/>
      <path fill="#3c3189" d="M120 428l70-88 92 124-40 74H148z"/><circle cx="92" cy="488" r="52" fill="#f4ead2"/>
      ${[[102, 300], [150, 300], [262, 354], [310, 354], [170, 444], [218, 444], [74, 480], [112, 480]].map(([x, y]) =>
        `<circle cx="${x}" cy="${y}" r="13" fill="#fff"/><circle cx="${x + 3}" cy="${y + 2}" r="6" fill="#1c1230"/>`).join('')}`,
    'old-city': () => `<rect width="400" height="600" fill="#bf5c36"/>
      <path fill="#2c4a54" d="M40 600V252c0-96 90-140 160-196 70 56 160 100 160 196v348z"/>
      <path fill="#f3e0c0" d="M66 600V262c0-78 76-116 134-164 58 48 134 86 134 164v338z"/>
      <g fill="#bf5c36">${repeat(5, (i) => `<path d="M${74 + i * 52} 600V508c0-26 18-38 22-44 4 6 22 18 22 44v92z"/>`)}</g>
      <g fill="#2c4a54">${repeat(8, (i) => `<circle cx="${89 + i * 32}" cy="436" r="5"/>`)}</g>`,
    'quiet-courts': () => `<rect width="400" height="600" fill="#e9e3d3"/>
      <path fill="#191a1f" d="M52 296l148-78 148 78zM64 306h272v22H64zM52 520h296v20H52zM36 548h328v24H36z"/>
      <g fill="#191a1f">${repeat(5, (i) => `<path d="M${76 + i * 56} 338h26v172h-26z"/>`)}</g>
      <circle cx="200" cy="268" r="17" fill="#9d2c20"/>`,
    'pepper-road': () => `<rect width="400" height="600" fill="#2f4a32"/>
      <path fill="none" stroke="#e8d9a8" stroke-width="5" d="M200 600C150 500 260 430 190 340s10-120 20-160"/>
      ${repeat(11, (i) => `<ellipse cx="${200 + (i % 2 ? 62 : -62)}" cy="${222 + i * 28}" rx="38" ry="17" fill="#7fa65a" transform="rotate(${i % 2 ? -28 : 28} ${200 + (i % 2 ? 62 : -62)} ${222 + i * 28})"/>`)}
      ${repeat(22, (i) => `<circle cx="${182 + (i % 3) * 18}" cy="${252 + i * 12}" r="9" fill="${i % 4 ? '#1c1c14' : '#b5412c'}"/>`)}`,
    'rain-kitchen': () => `<rect width="400" height="600" fill="#d9e2dc"/>
      <path fill="#1f5c66" d="M92 214h216v196H92z"/><path stroke="#d9e2dc" stroke-width="8" d="M200 214v196M92 312h216"/>
      <g stroke="#bfe0e2" stroke-width="3" stroke-linecap="round">${repeat(30, (i) => `<path d="M${102 + (i * 67) % 196} ${224 + (i * 41) % 150}l-6 20"/>`)}</g>
      <path fill="#c8742f" d="M116 470h168c0 62-34 94-84 94s-84-32-84-94z"/><path fill="#8d4c1b" d="M104 456h192v18H104z"/>
      <g fill="none" stroke="#1f5c66" stroke-width="5" stroke-linecap="round"><path d="M170 440c-14-18 14-24 0-44"/><path d="M230 440c-14-18 14-24 0-44"/></g>`,
    stepwell: () => `<rect width="400" height="600" fill="#d9a45f"/>
      ${repeat(7, (i) => `<path fill="${i % 2 ? '#b9763c' : '#8f5328'}" d="M${i * 24} ${220 + i * 42}h${400 - i * 48}v${600 - 220 - i * 42}H${i * 24}z"/>`)}
      <path fill="#1d5a63" d="M168 514h64v86h-64z"/>
      <g fill="#f3dfb6">${repeat(6, (i) => `<path d="M${20 + i * 24} ${252 + i * 42}h18l-9-14zM${362 - i * 24} ${252 + i * 42}h18l-9-14z"/>`)}</g>`,
    'blue-hour': () => `<rect width="400" height="600" fill="#243a8f"/>
      <circle cx="306" cy="226" r="26" fill="#f6ecd2"/><circle cx="318" cy="218" r="24" fill="#243a8f"/>
      <g fill="#5f86d6">${repeat(7, (i) => `<path d="M${i * 60 - 10} ${380 - (i * 37) % 90}h56v300h-56z"/>`)}</g>
      <g fill="#7fa8ee">${repeat(5, (i) => `<path d="M${i * 86 - 20} ${450 - (i * 53) % 70}h70v200h-70z"/>`)}</g>
      <g fill="#f4c653">${repeat(14, (i) => `<path d="M${14 + (i * 83) % 370} ${470 + (i * 29) % 100}h10v16h-10z"/>`)}</g>`,
    'cloud-collector': () => `<rect width="400" height="600" fill="#8fcbe8"/>
      <g fill="#fff"><circle cx="146" cy="292" r="38"/><circle cx="196" cy="268" r="52"/><circle cx="252" cy="298" r="36"/><path d="M146 292h106v38H146z"/></g>
      <path fill="none" stroke="#1f3b66" stroke-width="7" d="M124 350h152v26c26 16 28 30 28 56v108c0 22-14 34-34 34H130c-20 0-34-12-34-34V432c0-26 2-40 28-56z"/>
      <path fill="#e2532c" d="M118 334h164v20H118z"/>
      <g fill="#fff"><circle cx="170" cy="480" r="26"/><circle cx="204" cy="464" r="34"/><circle cx="238" cy="486" r="22"/><path d="M170 482h68v24h-68z"/></g>`,
    'orange-season': () => `<rect width="400" height="600" fill="#f1e6c8"/>
      <path fill="#2d5b3c" d="M188 600V420h24v180z"/><circle cx="200" cy="360" r="132" fill="#2d5b3c"/>
      ${[[150, 300], [232, 282], [200, 360], [128, 376], [272, 372], [168, 432], [244, 440]].map(([x, y]) =>
        `<circle cx="${x}" cy="${y}" r="25" fill="#ee7d1f"/><path fill="#9cc15f" d="M${x} ${y - 25}c8-14 22-14 26-8-6 10-16 14-26 8z"/>`).join('')}
      <circle cx="318" cy="530" r="25" fill="#ee7d1f"/>`,
    'last-local': () => `<rect width="400" height="600" fill="#17171f"/>
      <path fill="#f2c14e" d="M0 292h400v132H0z"/><path fill="#c23b2c" d="M0 424h400v34H0z"/>
      <g fill="#17171f">${repeat(5, (i) => `<path d="M${18 + i * 78} 316h56v76h-56z"/>`)}</g>
      <g fill="#f2c14e">${[[46, 372], [124, 366], [280, 370], [358, 376]].map(([x, y]) => `<circle cx="${x}" cy="${y - 16}" r="11"/><path d="M${x - 17} ${y + 20}c0-34 34-34 34 0z"/>`).join('')}</g>
      <g stroke="#6b6b78" stroke-width="4"><path d="M0 520h400M0 556h400"/>${repeat(10, (i) => `<path d="M${14 + i * 42} 512l-10 52"/>`)}</g>`,
    tiffin: () => `<rect width="400" height="600" fill="#cf3f2e"/>
      <path fill="none" stroke="#f6ead0" stroke-width="12" d="M138 296c0-92 124-92 124 0"/>
      ${repeat(4, (i) => `<rect x="124" y="${296 + i * 62}" width="152" height="54" rx="10" fill="#d9dde2"/><rect x="124" y="${296 + i * 62}" width="152" height="12" rx="6" fill="#f6f7f8"/>`)}
      <path stroke="#8e969f" stroke-width="10" d="M114 290v262M286 290v262"/>`,
  };

  /* ink: title colour. at: where the title sits. spine and stage: colours for the 3D book and hero slide. */
  const STYLE = {
    'salt-road': { ink: '#2a1a10', at: 'top', spine: '#a8441f', stage: '#7c3a20' },
    'night-ferry': { ink: '#f6ead0', at: 'top', spine: '#0a343f', stage: '#0b3a46' },
    attar: { ink: '#fbeee0', at: 'bottom', spine: '#5f1129', stage: '#62132c' },
    'tide-table': { ink: '#f6ead0', at: 'top', spine: '#0f1b3a', stage: '#111e42' },
    'monsoon-ledger': { ink: '#10231d', at: 'bottom', spine: '#4d6b5c', stage: '#3d5a4c' },
    'small-gods': { ink: '#2a1850', at: 'top', spine: '#d99f00', stage: '#b9411d' },
    'old-city': { ink: '#223c46', at: 'high', spine: '#9c4526', stage: '#823720' },
    'quiet-courts': { ink: '#191a1f', at: 'top', spine: '#b9b09a', stage: '#2c2d33' },
    'pepper-road': { ink: '#f4ead0', at: 'top', spine: '#1f3322', stage: '#223a26' },
    'rain-kitchen': { ink: '#123c44', at: 'top', spine: '#1f5c66', stage: '#174a53' },
    stepwell: { ink: '#2c1708', at: 'top', spine: '#8f5328', stage: '#6f3f1e' },
    'blue-hour': { ink: '#f6ecd2', at: 'top', spine: '#17265f', stage: '#1c2e74' },
    'cloud-collector': { ink: '#10264a', at: 'top', spine: '#4f9fc7', stage: '#1f5c84' },
    'orange-season': { ink: '#1f3f29', at: 'top', spine: '#c9601a', stage: '#8f460f' },
    'last-local': { ink: '#f6ead0', at: 'top', spine: '#c23b2c', stage: '#23232e' },
    tiffin: { ink: '#fff3da', at: 'top', spine: '#9c2a1e', stage: '#8e271c' },
  };

  const art = (id) => `<svg viewBox="0 0 400 600" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${ART[id]()}</svg>`;

  root.IFCovers = { art, style: (id) => STYLE[id] };
})(window);
