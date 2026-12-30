// SPDX-License-Identifier: GPL-2.0-only
/**
 * The camera menu of the zone metering display (`meterview.ts`; GR IV 1.20 / 1.21, test builds so far): a line
 * "Zone Metering Display" of the still shooting menu, last on the Exposure Settings page, showing On or Off, that
 * opens a submenu of five lines (as Date Imprint's, `datestamp-menu.ts`; the camera's own "AF Customize"-kind
 * submenu, record 10, has five too), each opening a list:
 *
 *   On/Off                    Off / On                                         byte 0 bit 0
 *   Style / Number of Zones   Hexagons 14 / 33 / 67, Squares 15 / 35 / 77      byte 0 bit 6 (squares), bits 1..2
 *   Show Values From          0 EV / 0.3 EV / .. / 2.3 EV                      byte 1 bits 0..2, stored ^ 3 (0 = 1 EV)
 *   Zones Shown               All / Only With a Value                          byte 0 bit 3
 *   Imprint on Picture        Off / On                                         byte 0 bit 4
 *
 * of the two setting bytes (`METER_BYTE`, `METER_THRESHOLD_BYTE`), which the module reads at every frame. Only the
 * On/Off line shows its value in the submenu (the camera's icons); the others have no value icon there (their
 * value-draw function is 0, as lines of the camera's own records 12, 13, 16 and 17), and their lists' rows are text
 * alone: the row is set with the camera's function and its icon then hidden.
 *
 * And an Fn function, 0x2F "Zone Metering Display" (`installFnToggle` of `lamp.ts`, as Constant Light's): offered
 * for the Fn buttons and the Movie button (pressed, held); a press switches the display on or off (bit 0 of the
 * first byte, the same the menu sets). Its icon is a hexagon on the tile of the camera's Fn icons. And an ADJ lever
 * function with the same name and icon, Off / On (`installAdjOnOff` of `lamp.ts`), the last of the functions.
 *
 * A submenu holds five lines at most. Until test firmware 178 the style and the number of zones were two lines and
 * the imprint was on a second line of the still menu ("Zone Metering Shooting", with "Take Picture": a full press
 * that takes no picture). The owner dropped Take Picture and wanted the imprint here, so the style and the number
 * are one list of six.
 */
import { FirmwareError } from '../../types';
import { assembleWords } from './arm';
import { ICON_CATALOG, LANGUAGES, LOOKUP_BOUNDS, Patch, concat, expectWord, u16le, u32le, widenTextRows } from './build';
import { assembleWords as asm, movImmediate, movWord } from './arm';
import { installAdjOnOff, installFnToggle } from './lamp';
import {
  DATESTAMP_ON_OFF_NAMES, DATESTAMP_STYLE_NAMES, ICON_OFF, ICON_ON, LIST_CONTROLLER_ID, LIST_SET_ITEM, StillLine, SUBMENU_CONTROLLER_ID, SUB_SET_ICON, TEXT_OFF, TEXT_ON,
  TOP_SET_TITLE, addListRecords, addSubmenuRecord, hookControllerFactory, installTexts, listTemplate, submenuTemplate,
} from './datestamp-menu';
import { METER_BARE, METER_BURN, METER_BYTE, METER_ON, METER_SQUARE, METER_ZONES_SHIFT } from './meterview';
import { adr } from '../target';

export const METER_MENU_ID = 0x020001f0;
export const METER_LIST_IDS = { on: 0x020001f1, layout: 0x020001f2, from: 0x020001f3, shown: 0x020001f4, burn: 0x020001f5 } as const;
/** Text numbers: the line, the lines of the submenu, and the lists' values (layouts: 3 for hexagons, 3 for squares; ev: 8). */
export const METER_TEXT = { name: 1060, onOff: 1061, layout: 1062, from: 1063, shown: 1064, burn: 1065, layouts: 1066, ev: 1072, all: 1080, valued: 1081 } as const;
/** Link Exposure and Focus Point: the last line of the Exposure Settings page (the new line follows it). */
const LINK_AE_AF_ID = 0x02000081;
/** The Fn function: above the function switches' bound 0x2D (sensor shift's is 0x2E). */
export const FN_METER = 0x2f;
/** Identity 25 of the ratio icon numbers, never given out (as 734..740). */
export const METER_ICON_ID = 741;
const TOP_SET_ICON = adr(0x5359d6f4); // (menu line, icon)
const SET_VISIBLE = adr(0x535acd84); // (view, visible)
/** A list row's icon view (the camera's row setter 0x5359E1BC shows it and gives it the icon). */
const ROW_ICON = 0xf0;

// In the camera's order of languages: cs da en fi fr de el hu it ja ko nl pl pt ru zh-CN es sv th zh-TW tr.
// Only characters the camera's own texts of the language have (core/test/metermenu.test.ts): hence "Standard" for the
// hexagons in Chinese and "honeycomb" in Japanese and Korean, and "lower limit" for the least difference shown.
export const METER_NAMES: readonly string[] = [
  'Zónové měření na displeji', 'Zonemåling på skærm', 'Zone Metering Display', 'Vyöhykemittauksen näyttö', 'Affichage mesure par zones', 'Zonenmessanzeige', 'Προβολή μέτρησης ζωνών',
  'Zónamérés kijelzése', 'Display misurazione a zone', 'ゾーン測光表示', '존 측광 표시', 'Zonemeting weergeven', 'Wyświetlanie pomiaru stref', 'Exibição de medição por zonas',
  'Зональный замер на экране', '分区测光显示', 'Visualización de medición por zonas', 'Zonmätning på skärm', 'แสดงการวัดแสงแบบโซน', '分區測光顯示', 'Bölge ölçümü göstergesi',
];
export const METER_ZONES_NAMES: readonly string[] = [
  'Počet zón', 'Antal zoner', 'Number of Zones', 'Vyöhykkeiden määrä', 'Nombre de zones', 'Anzahl der Zonen', 'Αριθμός ζωνών',
  'Zónák száma', 'Numero di zone', 'ゾーン数', '존 개수', 'Aantal zones', 'Liczba stref', 'Número de zonas',
  'Число зон', '分区数量', 'Número de zonas', 'Antal zoner', 'จำนวนโซน', '分區數量', 'Bölge sayısı',
];
export const METER_FROM_NAMES: readonly string[] = [
  'Zobrazit hodnoty od', 'Vis værdier fra', 'Show Values From', 'Näytä arvot alkaen', 'Afficher les valeurs à partir de', 'Werte anzeigen ab', 'Εμφάνιση τιμών από',
  'Értékek megjelenítése ettől', 'Mostra valori da', '数値表示の下限', '수치 표시 시작', 'Waarden tonen vanaf', 'Pokaż wartości od', 'Mostrar valores a partir de',
  'Показывать значения от', '数值显示下限', 'Mostrar valores desde', 'Visa värden från', 'แสดงค่าตั้งแต่', '數值顯示下限', 'Değerleri göstermeye başla',
];
export const METER_SHOWN_NAMES: readonly string[] = [
  'Zobrazené zóny', 'Viste zoner', 'Zones Shown', 'Näytettävät vyöhykkeet', 'Zones affichées', 'Angezeigte Zonen', 'Εμφανιζόμενες ζώνες',
  'Megjelenített zónák', 'Zone mostrate', '表示するゾーン', '표시할 존', 'Getoonde zones', 'Wyświetlane strefy', 'Zonas exibidas',
  'Отображаемые зоны', '分区显示方式', 'Zonas mostradas', 'Visade zoner', 'โซนที่แสดง', '分區顯示方式', 'Gösterilen bölgeler',
];
export const METER_HEXAGONS_NAMES: readonly string[] = [
  'Šestiúhelníky', 'Sekskanter', 'Hexagons', 'Kuusikulmiot', 'Hexagones', 'Sechsecke', 'Εξάγωνα',
  'Hatszögek', 'Esagoni', 'ハニカム', '벌집', 'Zeshoeken', 'Sześciokąty', 'Hexágonos',
  'Шестиугольники', '标准', 'Hexágonos', 'Hexagoner', 'หกเหลี่ยม', '標準', 'Altıgenler',
];
export const METER_SQUARES_NAMES: readonly string[] = [
  'Čtverce', 'Kvadrater', 'Squares', 'Neliöt', 'Carrés', 'Quadrate', 'Τετράγωνα',
  'Négyzetek', 'Quadrati', '正方形', '정사각형', 'Vierkanten', 'Kwadraty', 'Quadrados',
  'Квадраты', '方格', 'Cuadrados', 'Kvadrater', 'สี่เหลี่ยมจัตุรัส', '方格', 'Kareler',
];
export const METER_ALL_NAMES: readonly string[] = [
  'Všechny', 'Alle', 'All', 'Kaikki', 'Toutes', 'Alle', 'Όλες',
  'Mind', 'Tutte', 'すべて', '모두', 'Alle', 'Wszystkie', 'Todas',
  'Все', '全部显示', 'Todas', 'Alla', 'ทั้งหมด', '全部顯示', 'Tümü',
];
export const METER_VALUED_NAMES: readonly string[] = [
  'Jen s hodnotou', 'Kun med værdi', 'Only With a Value', 'Vain arvolliset', 'Avec valeur uniquement', 'Nur mit Wert', 'Μόνο με τιμή',
  'Csak értékkel', 'Solo con valore', '数値のあるゾーンのみ', '수치가 있는 존만', 'Alleen met waarde', 'Tylko z wartością', 'Só com valor',
  'Только со значением', '下限以内不显示', 'Solo con valor', 'Endast med värde', 'เฉพาะที่มีค่า', '下限以內不顯示', 'Yalnızca değerli',
];
export const METER_BURN_NAMES: readonly string[] = [
  'Vkopírovat do snímku', 'Stempl på billede', 'Imprint on Picture', 'Leimaa kuvaan', 'Imprimer sur la photo', 'In Bild einbelichten', 'Αποτύπωση στη φωτογραφία',
  'Rögzítés a képre', 'Stampa sulla foto', '画像に写し込み', '이미지에 각인', 'Afdrukken op foto', 'Nadruk na zdjęciu', 'Imprimir na foto',
  'Впечатывать в снимок', '照片上记录测光信息', 'Imprimir en la foto', 'Stämpla på bild', 'ประทับลงบนภาพ', '照片上記錄測光資訊', 'Fotoğrafa bas',
];
/** The numbers of zones: hexagons, then squares; a row of the list is the style's name and the number. */
export const METER_COUNT_TEXTS = ['14', '33', '67', '15 (5 x 3)', '35 (7 x 5)', '77 (11 x 7)'] as const;
/** The six rows of "Style / Number of Zones" in language k. */
export function meterLayoutNames(k: number): string[] {
  return METER_COUNT_TEXTS.map((n, i) => `${(i < 3 ? METER_HEXAGONS_NAMES : METER_SQUARES_NAMES)[k]} ${n}`);
}
/** The line's name: "Style / Number of Zones". */
export const meterLayoutTitles = (): string[] => DATESTAMP_STYLE_NAMES.map((n, k) => `${n} / ${METER_ZONES_NAMES[k]}`);
export const METER_EV_TEXTS = ['0 EV', '0.3 EV', '0.7 EV', '1 EV', '1.3 EV', '1.7 EV', '2 EV', '2.3 EV'] as const;

function fail(message: string): never {
  throw new FirmwareError('internal', `zone metering menu: ${message}`);
}
const lo = (v: number): number => v & 0xffff;
const hi = (v: number): number => v >>> 16;
/** r2 = the address of the first setting byte, r3 = that byte. */
const LOAD = `movw r2, #${lo(METER_BYTE)}; movt r2, #${hi(METER_BYTE)}; ldrb r3, [r2]`;

/** The texts (before anything draws them). */
export function installMeterTexts(patch: Patch): void {
  const all = (s: string): string[] => Array.from({ length: LANGUAGES }, () => s);
  const T = METER_TEXT;
  const entries: { id: number; names: readonly string[] }[] = [
    { id: T.name, names: METER_NAMES }, { id: T.onOff, names: DATESTAMP_ON_OFF_NAMES }, { id: T.layout, names: meterLayoutTitles() },
    { id: T.from, names: METER_FROM_NAMES }, { id: T.shown, names: METER_SHOWN_NAMES }, { id: T.burn, names: METER_BURN_NAMES },
    ...METER_COUNT_TEXTS.map((_, i) => ({ id: T.layouts + i, names: Array.from({ length: LANGUAGES }, (_x, k) => meterLayoutNames(k)[i]) })),
    ...METER_EV_TEXTS.map((s, k) => ({ id: T.ev + k, names: all(s) })),
    { id: T.all, names: METER_ALL_NAMES }, { id: T.valued, names: METER_VALUED_NAMES },
  ];
  if (entries.some((e) => e.names.length !== LANGUAGES) || new Set(entries.map((e) => e.id)).size !== entries.length) fail('texts');
  widenTextRows(patch, Math.max(...entries.map((e) => e.id)));
  installTexts(patch, entries);
}

/** The 40 x 40 icon: a pointy-top hexagon's outline on the tile of the camera's ADJ and Fn icons (as `drawLampIcon`). */
export function drawMeterIcon(): Uint8Array {
  const px = new Uint8Array(40 * 40 * 4);
  // Distance to the centre in "hexagon radii": 1 on the outline of a pointy-top hexagon with corner distance r.
  const hex = (x: number, y: number, r: number): number => {
    const dx = Math.abs(x - 20), dy = Math.abs(y - 20);
    return Math.max(dx / (r * 0.8660254), (dx * 0.5 + dy * 0.8660254) / (r * 0.8660254));
  };
  const cover = (x: number, y: number): number => (hex(x, y, 14) <= 1 && hex(x, y, 11) > 1) || hex(x, y, 3.2) <= 1 ? 1 : 0;
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      const i = (y * 40 + x) * 4;
      if (x < 1 || y < 1 || x > 38 || y > 38) px.set([255, 255, 255, 0], i);
      else if (x === 1 || y === 1 || x === 38 || y === 38) px.set([128, 128, 128, 255], i);
      else {
        let sum = 0;
        for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) sum += cover(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4);
        const v = sum / 16;
        px.set([Math.round(53 + (255 - 53) * v), Math.round(53 + (255 - 53) * v), Math.round(54 + (255 - 54) * v), 255], i);
      }
    }
  }
  return px;
}

/** The Fn function's icon (once, before the menus use it). Returns ICONBIN with the icon appended. */
export function installMeterIcon(patch: Patch, iconbin: Uint8Array): Uint8Array {
  if (patch.word(ICON_CATALOG + METER_ICON_ID * 4) !== 0) throw new FirmwareError('unexpected-layout', 'icon number already in use');
  const pad = (4 - (iconbin.length % 4)) % 4;
  const offset = iconbin.length + pad;
  const descriptor = patch.append(concat([u16le([1, 40, 40, 0]), u32le([offset / 4])]), 16);
  patch.write(ICON_CATALOG + METER_ICON_ID * 4, u32le([descriptor]));
  for (const [site, register] of LOOKUP_BOUNDS) {
    if ((patch.word(site) & 0xfff0f000) >>> 0 !== (0xe3000000 | (register << 12)) >>> 0) throw new FirmwareError('unexpected-layout', 'icon bound is not a MOVW');
    patch.setWord(site, movWord(register, Math.max(METER_ICON_ID, movImmediate(patch.word(site)))), 'icon upper bound');
  }
  return concat([iconbin, new Uint8Array(pad), drawMeterIcon()]);
}

/** The Fn function (after Constant Light's, before sensor shift's): a press switches the display over. */
export function installMeterFn(patch: Patch): number {
  const toggle = patch.append((at) => asm(`${LOAD}; eor r3, r3, #${METER_ON}; strb r3, [r2]; bx lr`, at), 16);
  installFnToggle(patch, FN_METER, METER_TEXT.name, METER_ICON_ID, toggle, 'zone metering');
  return toggle;
}

/** The still-menu line (its draw function; before the still menu is built): On or Off, and the name. */
export function meterStillLine(patch: Patch): StillLine {
  expectWord(patch, TOP_SET_ICON, 0xe1a0c00d);
  expectWord(patch, TOP_SET_TITLE, 0xe1a0c00d);
  const draw = patch.append((at) => assembleWords(
    `push {r4, lr}
     mov r4, r1
     ${LOAD}
     tst r3, #${METER_ON}; movweq r1, #${ICON_OFF}; movwne r1, #${ICON_ON}
     mov r0, r4; bl #${TOP_SET_ICON}
     mov r0, r4; movw r1, #${METER_TEXT.name}
     pop {r4, lr}; b #${TOP_SET_TITLE}`, at), 16);
  return { draw, id: METER_MENU_ID, after: LINK_AE_AF_ID };
}

/** The ADJ lever function (the last of the functions, after exposure preview's, Constant Light's and Sensor Shift's: 0x15 .. 0x18): Off / On of the display. */
export function installMeterAdj(patch: Patch, fn: number): number {
  return installAdjOnOff(patch, fn, {
    text: METER_TEXT.name, icon: METER_ICON_ID, most: 0x18, what: 'zone metering',
    current: `${LOAD}
     and r3, r3, #${METER_ON}; cmp r3, r1; moveq r0, #1; movne r0, #0; bx lr`,
    set: `cmp r1, #1; bxhi lr
     ${LOAD}
     bic r3, r3, #${METER_ON}; orr r3, r3, r1; strb r3, [r2]; bx lr`,
  });
}

export interface MeterMenuLayout { submenu: number; lists: number[]; handlers: Record<string, { count: number; draw: number; set: number; current: number }>; lineOnOff: number }

/** The submenu and its five lists (after the additions that copy the list and submenu tables first). */
export function installMeterMenu(patch: Patch): MeterMenuLayout {
  const T = METER_TEXT, I = METER_LIST_IDS;
  expectWord(patch, LIST_SET_ITEM, 0xe1a0c00d);
  expectWord(patch, LIST_SET_ITEM + 0x20, 0xe59400f0); // ldr r0, [r4, #0xf0]: the row's icon view, shown
  expectWord(patch, LIST_SET_ITEM + 0x28, (0xeb000000 | (((SET_VISIBLE - (LIST_SET_ITEM + 0x28) - 8) >> 2) & 0xffffff)) >>> 0);
  const code = (source: string): number => patch.append((at) => assembleWords(source, at), 16);
  const count = (n: number): number => code(`mov r0, #${n}; bx lr`);
  // Lists: this = r0; draw: item = r1, value = r2; set / is current: value = r1.
  const drawOnOff = code(
    `cmp r2, #1; bxhi lr
     mov r0, r1
     movweq r1, #${ICON_ON}; movweq r2, #${TEXT_ON}
     movwne r1, #${ICON_OFF}; movwne r2, #${TEXT_OFF}
     b #${LIST_SET_ITEM}`);
  // A row of text alone: value v gets text `base + v`; the icon hidden.
  const drawText = (base: number, n: number): number => code(
    `cmp r2, #${n - 1}; bxhi lr
     push {r4, lr}
     mov r4, r1
     movw ip, #${base}; add r2, r2, ip
     mov r0, r4; movw r1, #${ICON_ON}
     bl #${LIST_SET_ITEM}
     ldr r0, [r4, #${ROW_ICON}]; mov r1, #0
     bl #${SET_VISIBLE}
     pop {r4, pc}`);
  // One bit of the first byte: value 0 clear, 1 set.
  const setBit = (bit: number): number => code(
    `cmp r1, #1; bxhi lr
     ${LOAD}
     bic r3, r3, #${bit}; cmp r1, #0; orrne r3, r3, #${bit}; strb r3, [r2]; bx lr`);
  const isBit = (bit: number): number => code(
    `${LOAD}
     tst r3, #${bit}; moveq r3, #0; movne r3, #1
     cmp r3, r1; moveq r0, #1; movne r0, #0; bx lr`);
  const handlers = {
    on: { count: count(2), draw: drawOnOff, set: setBit(METER_ON), current: isBit(METER_ON) },
    // Style / Number of Zones: values 0..2 the hexagons' three numbers, 3..5 the squares'.
    layout: {
      count: count(6), draw: drawText(T.layouts, 6),
      set: code(`cmp r1, #5; bxhi lr
        ${LOAD}
        bic r3, r3, #${METER_SQUARE | (3 << METER_ZONES_SHIFT)}
        cmp r1, #3; subhs r1, r1, #3; orrhs r3, r3, #${METER_SQUARE}
        orr r3, r3, r1, lsl #${METER_ZONES_SHIFT}; strb r3, [r2]; bx lr`),
      current: code(`${LOAD}
        mov ip, r3, lsr #${METER_ZONES_SHIFT}; and ip, ip, #3; cmp ip, #3; moveq ip, #0
        tst r3, #${METER_SQUARE}; addne ip, ip, #3
        cmp ip, r1; moveq r0, #1; movne r0, #0; bx lr`),
    },
    from: {
      count: count(8), draw: drawText(T.ev, 8),
      set: code(`cmp r1, #7; bxhi lr
        ${LOAD}
        eor r1, r1, #3; strb r1, [r2, #1]; bx lr`),
      current: code(`${LOAD}
        ldrb r3, [r2, #1]; and r3, r3, #7; eor r3, r3, #3
        cmp r3, r1; moveq r0, #1; movne r0, #0; bx lr`),
    },
    shown: { count: count(2), draw: drawText(T.all, 2), set: setBit(METER_BARE), current: isBit(METER_BARE) },
    burn: { count: count(2), draw: drawOnOff, set: setBit(METER_BURN), current: isBit(METER_BURN) },
  };
  const template = listTemplate(patch);
  const record = (title: number, h: { count: number; draw: number; set: number; current: number }): Uint8Array => {
    const r = template.slice();
    const v = new DataView(r.buffer);
    v.setUint16(4, title, true);
    v.setUint32(0x0c, h.count, true);
    v.setUint32(0x14, h.draw, true);
    v.setUint32(0x24, h.set, true);
    v.setUint32(0x2c, h.current, true);
    for (const off of [0x10, 0x18, 0x28, 0x30]) v.setUint32(off, 0, true);
    return r;
  };
  const order = ['on', 'layout', 'from', 'shown', 'burn'] as const;
  const titles = { on: T.onOff, layout: T.layout, from: T.from, shown: T.shown, burn: T.burn };
  const lists = addListRecords(patch, order.map((k) => ({ id: I[k], record: record(titles[k], handlers[k]) })), 'zone metering');

  // The submenu: five lines; the first and the last show their value (the icon of On or Off).
  expectWord(patch, SUB_SET_ICON, 0xe1a0c00d);
  const lineOnOff = code(
    `${LOAD}
     mov r0, r1
     tst r3, #${METER_ON}; movweq r1, #${ICON_OFF}; movwne r1, #${ICON_ON}
     b #${SUB_SET_ICON}`);
  const lineBurn = code(
    `${LOAD}
     mov r0, r1
     tst r3, #${METER_BURN}; movweq r1, #${ICON_OFF}; movwne r1, #${ICON_ON}
     b #${SUB_SET_ICON}`);
  const sub = submenuTemplate(patch);
  const v = new DataView(sub.buffer);
  if (v.getUint32(0x28, true) !== 0x21c) fail('the submenu template\'s value icon place');
  v.setUint16(2, T.name, true);
  sub[6] = order.length;
  order.forEach((k, n) => {
    v.setUint16(8 + 2 * n, titles[k], true);
    v.setUint32(0x14 + 4 * n, I[k], true);
    v.setUint32(0x28 + 4 * n, 0x21c, true);
    v.setUint32(0x3c + 8 * n, k === 'on' ? lineOnOff : k === 'burn' ? lineBurn : 0, true);
    v.setUint32(0x40 + 8 * n, 0, true);
  });
  v.setUint16(8 + 2 * order.length, 0, true);
  const submenu = addSubmenuRecord(patch, METER_MENU_ID, sub, 'zone metering');
  // The controllers: the submenu's for the line, the list's for the five lines of the submenu.
  hookControllerFactory(patch,
    `movw ip, #${lo(METER_MENU_ID)}; movt ip, #${hi(METER_MENU_ID)}
     cmp r1, ip; bne lists
     movw r1, #${lo(SUBMENU_CONTROLLER_ID)}; movt r1, #${hi(SUBMENU_CONTROLLER_ID)}; b prior
     lists: sub ip, r1, ip; sub ip, ip, #1; cmp ip, #${order.length - 1}; bhi prior
     movw r1, #${lo(LIST_CONTROLLER_ID)}; movt r1, #${hi(LIST_CONTROLLER_ID)}`, 'zone metering: the submenu and list controllers');
  return { submenu, lists, handlers, lineOnOff };
}
