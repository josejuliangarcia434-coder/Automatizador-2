export type LiturgicalSeasonId =
  | 'adviento'
  | 'navidad'
  | 'cuaresma'
  | 'semana_santa'
  | 'pascua'
  | 'ordinario';

export type LiturgicalColorId = 'morado' | 'blanco' | 'verde' | 'rojo' | 'rosa';

export interface LiturgicalDayInfo {
  dateKey: string;
  seasonId: LiturgicalSeasonId;
  seasonLabel: string;
  color: LiturgicalColorId;
  colorLabel: string;
  colorHex: string;
  rosaryMysteries: string;
  feastName?: string;
  isHolyDayOrSpecial: boolean;
}

const COLOR_META: Record<LiturgicalColorId, { label: string; hex: string }> = {
  morado: { label: 'Morado', hex: '#7C3AED' },
  blanco: { label: 'Blanco / Dorado', hex: '#F59E0B' },
  verde: { label: 'Verde', hex: '#10B981' },
  rojo: { label: 'Rojo', hex: '#DC2626' },
  rosa: { label: 'Rosa', hex: '#EC4899' },
};

function parseLocalDateKey(dateKey: string): Date {
  const m = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return new Date();
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
}

function addDays(base: Date, days: number): Date {
  const d = new Date(base.getTime());
  d.setDate(d.getDate() + days);
  return d;
}

function toDayIndex(d: Date): number {
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
}

/** Anonymous Gregorian (Meeus/Jones/Butcher) algorithm for Easter Sunday */
function computeEasterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day, 12, 0, 0);
}

/** First Sunday of Advent: Sunday nearest Nov 30 (4th Sunday before Dec 25) */
function computeAdventStart(year: number): Date {
  const dec25 = new Date(year, 11, 25, 12, 0, 0);
  const dow = dec25.getDay(); // 0=Sun..6=Sat
  const daysBackTo4thSunday = dow === 0 ? 28 : dow + 21;
  return addDays(dec25, -daysBackTo4thSunday);
}

/** Baptism of the Lord (approx. Sunday after Jan 6) */
function computeBaptismOfLord(year: number): Date {
  const jan6 = new Date(year, 0, 6, 12, 0, 0);
  const dow = jan6.getDay();
  const daysToNextSunday = dow === 0 ? 7 : 7 - dow;
  return addDays(jan6, daysToNextSunday);
}

function getRosaryMysteries(day: Date, seasonId: LiturgicalSeasonId): string {
  const dow = day.getDay(); // 0=Dom, 1=Lun, 2=Mar, 3=Mié, 4=Jue, 5=Vie, 6=Sáb
  if (dow === 1 || dow === 6) return 'Misterios Gozosos';
  if (dow === 2 || dow === 5) return 'Misterios Dolorosos';
  if (dow === 4) return 'Misterios Luminosos';
  if (dow === 3) return 'Misterios Gloriosos';
  // Sunday varies by liturgical season
  if (seasonId === 'adviento' || seasonId === 'navidad') return 'Misterios Gozosos';
  if (seasonId === 'cuaresma' || seasonId === 'semana_santa') return 'Misterios Dolorosos';
  return 'Misterios Gloriosos';
}

export function getLiturgicalDayInfo(dateKey: string): LiturgicalDayInfo {
  const d = parseLocalDateKey(dateKey);
  const year = d.getFullYear();
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const idx = toDayIndex(d);

  const easter = computeEasterSunday(year);
  const easterIdx = toDayIndex(easter);
  const ashWedIdx = toDayIndex(addDays(easter, -46));
  const palmSunIdx = toDayIndex(addDays(easter, -7));
  const holyThuIdx = toDayIndex(addDays(easter, -3));
  const goodFriIdx = toDayIndex(addDays(easter, -2));
  const holySatIdx = toDayIndex(addDays(easter, -1));
  const ascensionIdx = toDayIndex(addDays(easter, 39));
  const pentecostIdx = toDayIndex(addDays(easter, 49));
  const corpusIdx = toDayIndex(addDays(easter, 60));
  const sacredHeartIdx = toDayIndex(addDays(easter, 68));
  const adventStart = computeAdventStart(year);
  const adventStartIdx = toDayIndex(adventStart);
  const christKingIdx = toDayIndex(addDays(adventStart, -7));
  const dec25Idx = toDayIndex(new Date(year, 11, 25, 12, 0, 0));
  const baptismIdx = toDayIndex(computeBaptismOfLord(year));

  let seasonId: LiturgicalSeasonId = 'ordinario';
  let seasonLabel = 'Tiempo Ordinario';
  let color: LiturgicalColorId = 'verde';
  let feastName: string | undefined;
  let isHolyDayOrSpecial = false;

  if (idx >= dec25Idx || idx <= baptismIdx) {
    seasonId = 'navidad';
    seasonLabel = 'Tiempo de Navidad';
    color = 'blanco';
  } else if (idx >= adventStartIdx) {
    seasonId = 'adviento';
    seasonLabel = 'Adviento';
    color = idx === toDayIndex(addDays(adventStart, 14)) ? 'rosa' : 'morado';
    if (idx === toDayIndex(addDays(adventStart, 14))) {
      feastName = 'Domingo Gaudete (III Adviento)';
    }
  } else if (idx >= palmSunIdx && idx < easterIdx) {
    seasonId = 'semana_santa';
    seasonLabel = 'Semana Santa';
    color = idx === palmSunIdx || idx === goodFriIdx ? 'rojo' : idx === holyThuIdx ? 'blanco' : 'morado';
    isHolyDayOrSpecial = true;
    if (idx === palmSunIdx) feastName = 'Domingo de Ramos';
    else if (idx === holyThuIdx) feastName = 'Jueves Santo';
    else if (idx === goodFriIdx) feastName = 'Viernes Santo';
    else if (idx === holySatIdx) feastName = 'Sábado Santo (Vigilia Pascual)';
  } else if (idx >= ashWedIdx && idx < palmSunIdx) {
    seasonId = 'cuaresma';
    seasonLabel = 'Cuaresma';
    const laetareIdx = toDayIndex(addDays(easter, -21));
    color = idx === laetareIdx ? 'rosa' : 'morado';
    if (idx === ashWedIdx) {
      feastName = 'Miércoles de Ceniza';
      isHolyDayOrSpecial = true;
    } else if (idx === laetareIdx) {
      feastName = 'Domingo Laetare (IV Cuaresma)';
    }
  } else if (idx >= easterIdx && idx <= pentecostIdx) {
    seasonId = 'pascua';
    seasonLabel = 'Tiempo Pascual';
    color = idx === pentecostIdx ? 'rojo' : 'blanco';
    if (idx === easterIdx) {
      feastName = 'Domingo de Resurrección (Pascua)';
      isHolyDayOrSpecial = true;
    } else if (idx === ascensionIdx) {
      feastName = 'Ascensión del Señor';
      isHolyDayOrSpecial = true;
    } else if (idx === pentecostIdx) {
      feastName = 'Domingo de Pentecostés';
      isHolyDayOrSpecial = true;
    }
  }

  // Moveable solemnities in Ordinary Time
  if (idx === corpusIdx) {
    feastName = 'Corpus Christi';
    color = 'blanco';
    isHolyDayOrSpecial = true;
  } else if (idx === sacredHeartIdx) {
    feastName = 'Sagrado Corazón de Jesús';
    color = 'blanco';
    isHolyDayOrSpecial = true;
  } else if (idx === christKingIdx) {
    feastName = 'Cristo Rey del Universo';
    color = 'blanco';
    isHolyDayOrSpecial = true;
  } else if (idx === baptismIdx) {
    feastName = 'Bautismo del Señor';
    color = 'blanco';
  }

  // Fixed solemnities and major Catholic feasts
  const md = `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const FIXED_FEASTS: Record<string, { name: string; color: LiturgicalColorId; special: boolean }> = {
    '01-01': { name: 'Santa María, Madre de Dios', color: 'blanco', special: true },
    '01-06': { name: 'Epifanía del Señor', color: 'blanco', special: true },
    '02-02': { name: 'Presentación del Señor (Candelaria)', color: 'blanco', special: false },
    '03-19': { name: 'Solemnidad de San José', color: 'blanco', special: true },
    '03-25': { name: 'Anunciación del Señor', color: 'blanco', special: true },
    '06-24': { name: 'Natividad de San Juan Bautista', color: 'blanco', special: false },
    '06-29': { name: 'San Pedro y San Pablo', color: 'rojo', special: true },
    '08-15': { name: 'Asunción de la Virgen María', color: 'blanco', special: true },
    '11-01': { name: 'Todos los Santos', color: 'blanco', special: true },
    '11-02': { name: 'Fieles Difuntos', color: 'morado', special: true },
    '12-08': { name: 'Inmaculada Concepción', color: 'blanco', special: true },
    '12-12': { name: 'Nuestra Señora de Guadalupe', color: 'blanco', special: true },
    '12-25': { name: 'Natividad del Señor (Navidad)', color: 'blanco', special: true },
  };

  if (FIXED_FEASTS[md] && !feastName) {
    feastName = FIXED_FEASTS[md].name;
    color = FIXED_FEASTS[md].color;
    isHolyDayOrSpecial = isHolyDayOrSpecial || FIXED_FEASTS[md].special;
  }

  return {
    dateKey,
    seasonId,
    seasonLabel,
    color,
    colorLabel: COLOR_META[color].label,
    colorHex: COLOR_META[color].hex,
    rosaryMysteries: getRosaryMysteries(d, seasonId),
    feastName,
    isHolyDayOrSpecial,
  };
}
