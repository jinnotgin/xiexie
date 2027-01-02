import type { Pt } from "../../src/features/practice/lib/freehand";

// 字 written fast in 4 pen strokes instead of 6, traced from a real phone screenshot.
export const CURSIVE_ZI: Pt[][] = [
  [[368, 770], [380, 782], [480, 792]],
  [[215, 857], [190, 870], [178, 890], [165, 960], [155, 1050], [165, 1055], [220, 1010], [340, 925], [490, 852], [600, 830], [665, 828], [715, 832], [790, 865]],
  [[270, 1158], [290, 1130], [410, 1060], [600, 982], [530, 1085], [470, 1190], [455, 1250], [458, 1290], [470, 1310], [520, 1340], [500, 1370], [410, 1430], [300, 1485]],
  [[210, 1403], [380, 1440], [520, 1475], [725, 1540]],
];

// 西 from a phone, with the left side and bottom joined into one L before the inner strokes
// (standard order puts the bottom last). Five pen strokes for six.
export const XI = {
  top: [[148, 95], [230, 88], [312, 80]] as Pt[],
  pie: [[190, 112], [187, 160], [160, 195]] as Pt[],
  inR: [[235, 112], [238, 185], [272, 188]] as Pt[],
  leftBottom: [[110, 155], [130, 195], [150, 237], [240, 238], [330, 240]] as Pt[],
  hengZhe: [[110, 155], [215, 152], [320, 150], [323, 195], [325, 240]] as Pt[],
};

// Fills in a traced polyline with points ~6px apart, the way the InkPad samples a real pen.
export const dense = (s: Pt[]): Pt[] => s.flatMap((b, i) => {
  if (!i) return [b];
  const a = s[i - 1], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 6));
  return Array.from({ length: n }, (_, k): Pt => [a[0] + (b[0] - a[0]) * (k + 1) / n, a[1] + (b[1] - a[1]) * (k + 1) / n]);
});

// 她 from a phone: a squat 女 with its 一 running on into a tall, narrow 也, and the 𠃌's hook
// written as a stroke of its own. Seven pen strokes for six. 他 fits it closely too.
export const TA = {
  nv: [[255, 90], [200, 210], [145, 340], [240, 420], [330, 510]] as Pt[],
  pie: [[295, 235], [190, 400], [75, 565]] as Pt[],
  heng: [[60, 355], [200, 335], [340, 320]] as Pt[],
  hengZheGou: [[350, 330], [450, 250], [550, 180], [640, 120], [650, 260], [665, 400]] as Pt[],
  shu: [[545, 60], [525, 200], [505, 340]] as Pt[],
  shuWanGou: [[425, 100], [400, 220], [385, 330], [395, 470], [470, 500], [630, 495], [790, 490], [800, 395]] as Pt[],
  hook: [[570, 245], [615, 320], [660, 400]] as Pt[],
};

// 已 from a phone, in two pen strokes for three: the 横折 curls straight on into the middle 横,
// which so runs right to left. 己 and 巳 fit it closely too.
export const YI: Pt[][] = [
  [[367, 844], [380, 832], [410, 824], [440, 816], [475, 811], [510, 808], [583, 808], [600, 817], [612, 832], [617, 862], [617, 940], [608, 975], [597, 1015], [585, 1045], [573, 1060], [545, 1070], [515, 1075], [482, 1078], [435, 1078], [400, 1083], [380, 1093]],
  [[402, 983], [395, 969], [397, 1000], [400, 1055], [400, 1205], [403, 1235], [413, 1265], [430, 1292], [452, 1310], [478, 1317], [555, 1317], [625, 1297], [695, 1267], [712, 1245], [723, 1205], [723, 1122]],
];
