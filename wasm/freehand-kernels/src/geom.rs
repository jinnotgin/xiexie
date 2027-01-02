use core::f64::consts::PI;
use std::collections::BTreeMap;

const N: usize = 64;
const BAND: f64 = 0.3;
const COS_WEIGHT: f64 = 0.4;
const OFFSET_WEIGHT: f64 = 0.5;
const AIR_LENGTH: f64 = 0.4;
const AIR_AIR: f64 = 0.5;
const AIR_OVER_INK: f64 = 0.12;
const INK_OVER_AIR: f64 = 0.024;
const DIR_WEIGHT: f64 = 0.18;
const REORDER_PENALTY: f64 = 0.004;
const CLOUD_POINTS: usize = 48;
const CHAMFER_WEIGHT: f64 = 0.35;
const CHAMFER_HEADING: f64 = 0.14;
const HEADING_WEIGHT: f64 = 0.12;
const REVERSE_MARGIN: f64 = 0.02;
const EXACT: f64 = 0.01;
const FINISHED_FIT: f64 = 0.9;

const ASPECT: f64 = 0.65;
const HALVES: f64 = 0.3;
const MIN_SPREAD: f64 = 0.25;

const GRID: usize = 8;
const GRID_HALF: f64 = 0.55;
const GRID_SCALE: f64 = (GRID as f64 - 1.0) / (2.0 * GRID_HALF);
const GRID_MAX: f64 = GRID as f64 - 1.0001;
const INV_TWO_PI: f64 = 1.0 / (2.0 * PI);

const SAMPLES: usize = 6;
const REACH: f64 = 0.11;
const REACH_SQ: f64 = REACH * REACH;
const SHORT_STROKE: f64 = 0.14;

type Pt = [f64; 2];

#[derive(Clone)]
struct Path {
    x: [f32; N],
    y: [f32; N],
    ux: [f32; N],
    uy: [f32; N],
    ox: [f32; N],
    oy: [f32; N],
    s: [i16; N],
}

#[derive(Clone, Copy)]
struct Sampled {
    x: [f32; SAMPLES],
    y: [f32; SAMPLES],
    ux: [f32; SAMPLES],
    uy: [f32; SAMPLES],
}

#[derive(Clone, Copy)]
struct Cloud {
    x: [f32; CLOUD_POINTS],
    y: [f32; CLOUD_POINTS],
    ux: [f32; CLOUD_POINTS],
    uy: [f32; CLOUD_POINTS],
}

struct Shape {
    strokes: Vec<Vec<Pt>>,
    samples: Vec<Sampled>,
    path: Path,
    d8: [f32; GRID * GRID * 8],
    cloud: Option<Cloud>,
}

struct RefEntry {
    raw_medians: Vec<Vec<Pt>>,
    shape: Shape,
}

#[derive(Clone)]
struct Fit {
    plain: f64,
    cost: f64,
    aligned: f64,
    strokes: Vec<Vec<Pt>>,
    path: Path,
    changed: bool,
}

struct Nudge {
    cx: f64,
    cy: f64,
    tx: f64,
    ty: f64,
    sx: f64,
    sy: f64,
    hx: f64,
    hy: f64,
}

struct GeomState {
    refs: BTreeMap<u32, RefEntry>,
    ink: Option<Shape>,
    fits: BTreeMap<u32, Fit>,
    dtw_table: [f64; N * N],
    dtw_steps: [u8; N * N],
}

impl GeomState {
    const fn new() -> Self {
        Self {
            refs: BTreeMap::new(),
            ink: None,
            fits: BTreeMap::new(),
            dtw_table: [0.0; N * N],
            dtw_steps: [0; N * N],
        }
    }
}

struct SyncState(core::cell::UnsafeCell<GeomState>);
unsafe impl Sync for SyncState {}

static STATE: SyncState = SyncState(core::cell::UnsafeCell::new(GeomState::new()));

#[inline(always)]
unsafe fn state_mut() -> &'static mut GeomState {
    &mut *STATE.0.get()
}

#[inline(always)]
fn dist(a: Pt, b: Pt) -> f64 {
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    (dx * dx + dy * dy).sqrt()
}

#[inline(always)]
fn dot_d8(a: &[f32; 512], b: &[f32; 512]) -> f64 {
    let mut s = 0.0f64;
    for i in 0..512 {
        s += (a[i] as f64) * (b[i] as f64);
    }
    s
}

#[inline(always)]
fn dir_cost(a: &[f32; 512], b: &[f32; 512]) -> f64 {
    DIR_WEIGHT * (1.0 - dot_d8(a, b)).max(0.0)
}

unsafe fn unpack_strokes(xy_ptr: *const f32, off_ptr: *const i32, n_strokes: usize) -> Vec<Vec<Pt>> {
    let mut out = Vec::with_capacity(n_strokes);
    for s in 0..n_strokes {
        let a = *off_ptr.add(s) as usize;
        let b = *off_ptr.add(s + 1) as usize;
        if b <= a {
            continue;
        }
        let mut st = Vec::with_capacity(b - a);
        for p in a..b {
            st.push([*xy_ptr.add(p * 2) as f64, *xy_ptr.add(p * 2 + 1) as f64]);
        }
        out.push(st);
    }
    out
}

fn normalize(strokes: &[Vec<Pt>], flip_y: bool) -> Vec<Vec<Pt>> {
    let mut pts: Vec<Vec<Pt>> = Vec::with_capacity(strokes.len());
    let mut total = 0.0f64;
    let mut cx = 0.0f64;
    let mut cy = 0.0f64;
    for st in strokes {
        let mut out = Vec::with_capacity(st.len());
        for (i, &[x, ry]) in st.iter().enumerate() {
            let y = if flip_y { -ry } else { ry };
            out.push([x, y]);
            if i > 0 {
                let [px, py] = out[i - 1];
                let dx = x - px;
                let dy = y - py;
                let len = (dx * dx + dy * dy).sqrt();
                total += len;
                cx += 0.5 * (x + px) * len;
                cy += 0.5 * (y + py) * len;
            }
        }
        if st.len() == 1 {
            total += 1e-3;
            cx += out[0][0] * 1e-3;
            cy += out[0][1] * 1e-3;
        }
        pts.push(out);
    }
    if total == 0.0 {
        for s in &mut pts {
            for p in s {
                *p = [0.0, 0.0];
            }
        }
        return pts;
    }
    cx /= total;
    cy /= total;

    let (mut sqx0, mut sqx1, mut wx0, mut wx1) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    let (mut sqy0, mut sqy1, mut wy0, mut wy1) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    for s in &pts {
        for i in 1..s.len() {
            let [x0, y0] = s[i - 1];
            let [x1, y1] = s[i];
            let dx = x1 - x0;
            let dy = y1 - y0;
            let len = (dx * dx + dy * dy).sqrt();
            let px = x0 - cx;
            let qx = x1 - cx;
            let vx = len * (px * px + px * qx + qx * qx) / 3.0;
            if px + qx < 0.0 {
                sqx0 += vx;
                wx0 += len;
            } else {
                sqx1 += vx;
                wx1 += len;
            }
            let py = y0 - cy;
            let qy = y1 - cy;
            let vy = len * (py * py + py * qy + qy * qy) / 3.0;
            if py + qy < 0.0 {
                sqy0 += vy;
                wy0 += len;
            } else {
                sqy1 += vy;
                wy1 += len;
            }
        }
    }
    let x_all = ((sqx0 + sqx1) / total).sqrt();
    let y_all = ((sqy0 + sqy1) / total).sqrt();
    let side_scale = |all: f64, v: f64, w: f64| -> f64 {
        let side = if w > 1e-6 {
            let s = (v / w).sqrt();
            if s != 0.0 { s } else if all != 0.0 { all } else { 1.0 }
        } else if all != 0.0 {
            all
        } else {
            1.0
        };
        (all / side).clamp(0.65, 1.55).powf(HALVES)
    };
    let xs0 = side_scale(x_all, sqx0, wx0);
    let xs1 = side_scale(x_all, sqx1, wx1);
    let ys0 = side_scale(y_all, sqy0, wy0);
    let ys1 = side_scale(y_all, sqy1, wy1);

    let mut size = ((x_all * x_all + y_all * y_all) * 0.5).sqrt();
    if size == 0.0 {
        size = 1.0;
    }
    let inv_s12 = 1.0 / (12.0f64).sqrt();
    let size_pow = size.powf(1.0 - ASPECT);
    let scale = |all: f64| inv_s12 / (all.max(MIN_SPREAD * size).powf(ASPECT) * size_pow);
    let kx = scale(x_all);
    let ky = scale(y_all);
    let (kx0, kx1, ky0, ky1) = (kx * xs0, kx * xs1, ky * ys0, ky * ys1);
    for s in &mut pts {
        for p in s {
            let (x, y) = (p[0], p[1]);
            p[0] = (x - cx) * if x < cx { kx0 } else { kx1 };
            p[1] = (y - cy) * if y < cy { ky0 } else { ky1 };
        }
    }
    pts
}

struct Seg {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
    s: i16,
    from: f64,
    to: f64,
}

fn to_path(strokes: &[Vec<Pt>]) -> Path {
    let mut segs: Vec<Seg> = Vec::with_capacity(128);
    let mut cum = 0.0f64;
    let mut last: Option<Pt> = None;
    for (si, st) in strokes.iter().enumerate() {
        if st.is_empty() {
            continue;
        }
        if let Some(lp) = last {
            let len = dist(lp, st[0]) * AIR_LENGTH;
            if len > 1e-9 {
                segs.push(Seg { x0: lp[0], y0: lp[1], x1: st[0][0], y1: st[0][1], s: -1, from: cum, to: cum + len });
                cum += len;
            }
        }
        if st.len() == 1 {
            let p = st[0];
            segs.push(Seg { x0: p[0], y0: p[1], x1: p[0], y1: p[1], s: si as i16, from: cum, to: cum + 1e-4 });
            cum += 1e-4;
        } else {
            for i in 1..st.len() {
                let len = dist(st[i - 1], st[i]);
                if len > 1e-9 {
                    segs.push(Seg {
                        x0: st[i - 1][0],
                        y0: st[i - 1][1],
                        x1: st[i][0],
                        y1: st[i][1],
                        s: si as i16,
                        from: cum,
                        to: cum + len,
                    });
                    cum += len;
                }
            }
        }
        last = Some(st[st.len() - 1]);
    }
    let mut out = Path {
        x: [0.0; N],
        y: [0.0; N],
        ux: [0.0; N],
        uy: [0.0; N],
        ox: [0.0; N],
        oy: [0.0; N],
        s: [0; N],
    };
    if segs.is_empty() {
        return out;
    }
    let inv_nm1 = 1.0 / ((N - 1) as f64);
    let mut j = 0usize;
    for k in 0..N {
        let d = cum * (k as f64) * inv_nm1;
        while j < segs.len() - 1 && segs[j].to < d {
            j += 1;
        }
        let g = &segs[j];
        let span = g.to - g.from;
        let r = (d - g.from) / if span != 0.0 { span } else { 1.0 };
        let dx = g.x1 - g.x0;
        let dy = g.y1 - g.y0;
        out.x[k] = (g.x0 + dx * r) as f32;
        out.y[k] = (g.y0 + dy * r) as f32;
        let len = (dx * dx + dy * dy).sqrt();
        if len > 1e-9 {
            out.ux[k] = (dx / len) as f32;
            out.uy[k] = (dy / len) as f32;
        } else {
            out.ux[k] = 1.0;
            out.uy[k] = 0.0;
        }
        out.s[k] = g.s;
    }
    let w = ((N as f64 * 0.1).round() as usize).max(2);
    for k in 0..N {
        let prev = if k > 0 && out.s[k - 1] == out.s[k] { k - 1 } else { k };
        let next = if k < N - 1 && out.s[k + 1] == out.s[k] { k + 1 } else { k };
        let dx = (out.x[next] - out.x[prev]) as f64;
        let dy = (out.y[next] - out.y[prev]) as f64;
        let len = (dx * dx + dy * dy).sqrt();
        if len > 1e-5 {
            out.ux[k] = (dx / len) as f32;
            out.uy[k] = (dy / len) as f32;
        }
        let lo = k.saturating_sub(w);
        let hi = (k + w).min(N - 1);
        let (mut mx, mut my) = (0.0f64, 0.0f64);
        for t in lo..=hi {
            mx += out.x[t] as f64;
            my += out.y[t] as f64;
        }
        let inv = 1.0 / ((hi - lo + 1) as f64);
        out.ox[k] = (out.x[k] as f64 - mx * inv) as f32;
        out.oy[k] = (out.y[k] as f64 - my * inv) as f32;
    }
    out
}

fn dir_map_d8(strokes: &[Vec<Pt>]) -> [f32; 512] {
    let mut raw = [0.0f32; 512];
    for s in strokes {
        for i in 1..s.len() {
            let [x0, y0] = s[i - 1];
            let dx = s[i][0] - x0;
            let dy = s[i][1] - y0;
            let len = (dx * dx + dy * dy).sqrt();
            if len < 1e-6 {
                continue;
            }
            let dir = (dy.atan2(dx) * INV_TWO_PI + 1.0) * 8.0;
            let d0 = dir.floor();
            let fd = dir - d0;
            let b0 = (d0 as isize & 7) as usize;
            let b1 = (b0 + 1) & 7;
            let steps = (len / 0.03).ceil() as usize;
            let w = len / (steps as f64);
            let w0 = w * (1.0 - fd);
            let w1 = w * fd;
            for t in 0..steps {
                let u = (t as f64 + 0.5) / (steps as f64);
                let gx = ((x0 + dx * u + GRID_HALF) * GRID_SCALE).clamp(0.0, GRID_MAX);
                let gy = ((y0 + dy * u + GRID_HALF) * GRID_SCALE).clamp(0.0, GRID_MAX);
                let ix = gx as usize;
                let iy = gy as usize;
                let fx = gx - ix as f64;
                let fy = gy - iy as f64;
                let (fx1, fy1) = (1.0 - fx, 1.0 - fy);
                let (s00, s10, s01, s11) = (fx1 * fy1, fx * fy1, fx1 * fy, fx * fy);
                let c00 = (iy * GRID + ix) * 8;
                let c10 = c00 + 8;
                let c01 = c00 + GRID * 8;
                let c11 = c01 + 8;
                raw[c00 + b0] += (s00 * w0) as f32;
                raw[c00 + b1] += (s00 * w1) as f32;
                raw[c10 + b0] += (s10 * w0) as f32;
                raw[c10 + b1] += (s10 * w1) as f32;
                raw[c01 + b0] += (s01 * w0) as f32;
                raw[c01 + b1] += (s01 * w1) as f32;
                raw[c11 + b0] += (s11 * w0) as f32;
                raw[c11 + b1] += (s11 * w1) as f32;
            }
        }
    }
    let mut sq8 = 0.0f64;
    for v in &mut raw {
        let sv = (*v as f64).sqrt();
        *v = sv as f32;
        sq8 += sv * sv;
    }
    let denom = sq8.sqrt();
    let k8 = (1.0 / if denom != 0.0 { denom } else { 1.0 }) as f32;
    for v in &mut raw {
        *v *= k8;
    }
    raw
}

fn sample_stroke(st: &[Pt]) -> Sampled {
    let mut out = Sampled {
        x: [0.0; SAMPLES],
        y: [0.0; SAMPLES],
        ux: [0.0; SAMPLES],
        uy: [0.0; SAMPLES],
    };
    if st.len() == 1 {
        out.x.fill(st[0][0] as f32);
        out.y.fill(st[0][1] as f32);
        return out;
    }
    let mut cum = Vec::with_capacity(st.len());
    cum.push(0.0f64);
    for i in 1..st.len() {
        cum.push(cum[i - 1] + dist(st[i - 1], st[i]));
    }
    let total = *cum.last().unwrap();
    let mut j = 0usize;
    for k in 0..SAMPLES {
        let d = total * (k as f64) / ((SAMPLES - 1) as f64);
        while j < st.len() - 2 && cum[j + 1] < d {
            j += 1;
        }
        let span = cum[j + 1] - cum[j];
        let r = (d - cum[j]) / if span != 0.0 { span } else { 1.0 };
        out.x[k] = (st[j][0] + (st[j + 1][0] - st[j][0]) * r) as f32;
        out.y[k] = (st[j][1] + (st[j + 1][1] - st[j][1]) * r) as f32;
    }
    for k in 0..SAMPLES {
        let p = k.saturating_sub(1);
        let q = (k + 1).min(SAMPLES - 1);
        let dx = (out.x[q] - out.x[p]) as f64;
        let dy = (out.y[q] - out.y[p]) as f64;
        let len = (dx * dx + dy * dy).sqrt();
        let inv = 1.0 / if len != 0.0 { len } else { 1.0 };
        out.ux[k] = (dx * inv) as f32;
        out.uy[k] = (dy * inv) as f32;
    }
    out
}

fn ink_cloud(strokes: &[Vec<Pt>]) -> Cloud {
    let mut segs: Vec<Seg> = Vec::with_capacity(128);
    let mut cum = 0.0f64;
    for (si, st) in strokes.iter().enumerate() {
        if st.len() == 1 {
            let p = st[0];
            segs.push(Seg { x0: p[0], y0: p[1], x1: p[0], y1: p[1], s: si as i16, from: cum, to: cum + 1e-4 });
            cum += 1e-4;
            continue;
        }
        for i in 1..st.len() {
            let len = dist(st[i - 1], st[i]);
            if len > 1e-9 {
                segs.push(Seg {
                    x0: st[i - 1][0],
                    y0: st[i - 1][1],
                    x1: st[i][0],
                    y1: st[i][1],
                    s: si as i16,
                    from: cum,
                    to: cum + len,
                });
                cum += len;
            }
        }
    }
    let mut out = Cloud {
        x: [0.0; CLOUD_POINTS],
        y: [0.0; CLOUD_POINTS],
        ux: [0.0; CLOUD_POINTS],
        uy: [0.0; CLOUD_POINTS],
    };
    if segs.is_empty() {
        return out;
    }
    let mut s_arr = [0i16; CLOUD_POINTS];
    let inv_n = 1.0 / (CLOUD_POINTS as f64);
    let mut j = 0usize;
    for k in 0..CLOUD_POINTS {
        let d = cum * (k as f64 + 0.5) * inv_n;
        while j < segs.len() - 1 && segs[j].to < d {
            j += 1;
        }
        let g = &segs[j];
        let span = g.to - g.from;
        let r = (d - g.from) / if span != 0.0 { span } else { 1.0 };
        let dx = g.x1 - g.x0;
        let dy = g.y1 - g.y0;
        out.x[k] = (g.x0 + dx * r) as f32;
        out.y[k] = (g.y0 + dy * r) as f32;
        s_arr[k] = g.s;
        let len = (dx * dx + dy * dy).sqrt();
        if len > 1e-9 {
            out.ux[k] = (dx / len) as f32;
            out.uy[k] = (dy / len) as f32;
        } else {
            out.ux[k] = 1.0;
            out.uy[k] = 0.0;
        }
    }
    for k in 0..CLOUD_POINTS {
        let prev = if k > 0 && s_arr[k - 1] == s_arr[k] { k - 1 } else { k };
        let next = if k < CLOUD_POINTS - 1 && s_arr[k + 1] == s_arr[k] { k + 1 } else { k };
        let dx = (out.x[next] - out.x[prev]) as f64;
        let dy = (out.y[next] - out.y[prev]) as f64;
        let len = (dx * dx + dy * dy).sqrt();
        if len > 1e-6 {
            out.ux[k] = (dx / len) as f32;
            out.uy[k] = (dy / len) as f32;
        }
    }
    out
}

fn ink_chamfer(a: &Cloud, b: &Cloud) -> f64 {
    let half = |p: &Cloud, q: &Cloud| -> f64 {
        let mut sum = 0.0f64;
        for i in 0..CLOUD_POINTS {
            let (px, py, pux, puy) = (p.x[i] as f64, p.y[i] as f64, p.ux[i] as f64, p.uy[i] as f64);
            let mut best = f64::INFINITY;
            let mut best_sq = f64::INFINITY;
            for j in 0..CLOUD_POINTS {
                let dx = px - q.x[j] as f64;
                let dy = py - q.y[j] as f64;
                let d2 = dx * dx + dy * dy;
                if d2 >= best_sq {
                    continue;
                }
                let c = d2.sqrt() + CHAMFER_HEADING * (1.0 - (pux * q.ux[j] as f64 + puy * q.uy[j] as f64));
                if c < best {
                    best = c;
                    best_sq = c * c;
                }
            }
            sum += best;
        }
        sum / (CLOUD_POINTS as f64)
    };
    0.5 * (half(a, b) + half(b, a))
}

fn shape_of(strokes: Vec<Vec<Pt>>, need_cloud: bool) -> Shape {
    let samples = strokes.iter().map(|s| sample_stroke(s)).collect();
    let path = to_path(&strokes);
    let d8 = dir_map_d8(&strokes);
    let cloud = if need_cloud { Some(ink_cloud(&strokes)) } else { None };
    Shape { strokes, samples, path, d8, cloud }
}

fn assign(cost: &[f64], rows: usize, cols: usize) -> Vec<usize> {
    let mut u = vec![0.0f64; rows + 1];
    let mut v = vec![0.0f64; cols + 1];
    let mut row_of = vec![0usize; cols + 1];
    let mut way = vec![0usize; cols + 1];
    for i in 1..=rows {
        let mut min = vec![f64::INFINITY; cols + 1];
        let mut used = vec![false; cols + 1];
        row_of[0] = i;
        let mut j0 = 0usize;
        loop {
            used[j0] = true;
            let i0 = row_of[j0];
            let mut delta = f64::INFINITY;
            let mut j1 = 0usize;
            for j in 1..=cols {
                if used[j] {
                    continue;
                }
                let c = cost[(i0 - 1) * cols + j - 1] - u[i0] - v[j];
                if c < min[j] {
                    min[j] = c;
                    way[j] = j0;
                }
                if min[j] < delta {
                    delta = min[j];
                    j1 = j;
                }
            }
            for j in 0..=cols {
                if used[j] {
                    u[row_of[j]] += delta;
                    v[j] -= delta;
                } else {
                    min[j] -= delta;
                }
            }
            j0 = j1;
            if row_of[j0] == 0 {
                break;
            }
        }
        while j0 != 0 {
            row_of[j0] = row_of[way[j0]];
            j0 = way[j0];
        }
    }
    let mut out = vec![0usize; rows];
    for j in 1..=cols {
        if row_of[j] != 0 {
            out[row_of[j] - 1] = j - 1;
        }
    }
    out
}

fn canonicalize(strokes: &[Vec<Pt>], ink: &[Sampled], ref_s: &[Sampled]) -> (Vec<Vec<Pt>>, bool, bool) {
    let m = ink.len();
    let n = ref_s.len();
    let mut cost = vec![0.0f64; m * n];
    let mut backwards = vec![false; m * n];
    for i in 0..m {
        for j in 0..n {
            let a = &ink[i];
            let b = &ref_s[j];
            let (mut fwd, mut rev) = (0.0f64, 0.0f64);
            for k in 0..SAMPLES {
                let r = SAMPLES - 1 - k;
                let (ax, ay, aux, auy) = (a.x[k] as f64, a.y[k] as f64, a.ux[k] as f64, a.uy[k] as f64);
                let (fdx, fdy) = (ax - b.x[k] as f64, ay - b.y[k] as f64);
                let (rdx, rdy) = (ax - b.x[r] as f64, ay - b.y[r] as f64);
                fwd += (fdx * fdx + fdy * fdy).sqrt() + HEADING_WEIGHT * (1.0 - aux * b.ux[k] as f64 - auy * b.uy[k] as f64);
                rev += (rdx * rdx + rdy * rdy).sqrt() + HEADING_WEIGHT * (1.0 + aux * b.ux[r] as f64 + auy * b.uy[r] as f64);
            }
            let turn = rev / (SAMPLES as f64) + REVERSE_MARGIN < fwd / (SAMPLES as f64);
            cost[i * n + j] = (if turn { rev } else { fwd }) / (SAMPLES as f64);
            backwards[i * n + j] = turn;
        }
    }
    let ref_of = if m <= n {
        assign(&cost, m, n)
    } else {
        let mut flipped = vec![0.0f64; n * m];
        for j in 0..n {
            for i in 0..m {
                flipped[j * m + i] = cost[i * n + j];
            }
        }
        let mut out = vec![usize::MAX; m];
        for (j, i) in assign(&flipped, n, m).into_iter().enumerate() {
            out[i] = j;
        }
        for i in 0..m {
            if out[i] == usize::MAX {
                let mut best = 0;
                for j in 1..n {
                    if cost[i * n + j] < cost[i * n + best] {
                        best = j;
                    }
                }
                out[i] = best;
            }
        }
        out
    };
    let mut turned = false;
    let mut reordered = false;
    for i in 1..m {
        if ref_of[i] < ref_of[i - 1] {
            reordered = true;
        }
    }
    let mut keyed: Vec<(usize, Vec<Pt>)> = Vec::with_capacity(m);
    for (i, st) in strokes.iter().enumerate() {
        let turn = backwards[i * n + ref_of[i]];
        turned |= turn;
        let mut s = st.clone();
        if turn {
            s.reverse();
        }
        keyed.push((ref_of[i], s));
    }
    keyed.sort_by_key(|(k, _)| *k);
    let sorted = keyed.into_iter().map(|(_, s)| s).collect();
    (sorted, turned, turned || reordered)
}

fn dtw(ink: &Path, ref_p: &Path, table: &mut [f64; N * N], steps: &mut [u8; N * N]) -> f64 {
    let w = ((N as f64) * BAND).ceil() as usize;
    table.fill(f64::INFINITY);
    for i in 0..N {
        let row = i * N;
        let prev_row = row.wrapping_sub(N);
        let (x, y) = (ink.x[i] as f64, ink.y[i] as f64);
        let (ux, uy) = (ink.ux[i] as f64, ink.uy[i] as f64);
        let (ox, oy) = (ink.ox[i] as f64, ink.oy[i] as f64);
        let air = ink.s[i] < 0;
        let j_min = i.saturating_sub(w);
        let j_max = (i + w).min(N - 1);
        for j in j_min..=j_max {
            let dx = x - ref_p.x[j] as f64;
            let dy = y - ref_p.y[j] as f64;
            let ref_air = ref_p.s[j] < 0;
            let mut cost = (dx * dx + dy * dy).sqrt();
            if air && ref_air {
                cost *= AIR_AIR;
            } else {
                let dox = ox - ref_p.ox[j] as f64;
                let doy = oy - ref_p.oy[j] as f64;
                cost += COS_WEIGHT * (1.0 - (ux * ref_p.ux[j] as f64 + uy * ref_p.uy[j] as f64))
                    + OFFSET_WEIGHT * (dox * dox + doy * doy).sqrt();
                if air {
                    cost += AIR_OVER_INK;
                } else if ref_air {
                    cost += INK_OVER_AIR;
                }
            }
            let cell = row + j;
            if i == 0 && j == 0 {
                table[0] = cost;
                steps[0] = 0;
                continue;
            }
            let both = if i > 0 && j > 0 { table[prev_row + j - 1] } else { f64::INFINITY };
            let up = if i > 0 { table[prev_row + j] } else { f64::INFINITY };
            let left = if j > 0 { table[cell - 1] } else { f64::INFINITY };
            if both <= up && both <= left {
                table[cell] = both + cost;
                steps[cell] = 1;
            } else if up <= left {
                table[cell] = up + cost;
                steps[cell] = 2;
            } else {
                table[cell] = left + cost;
                steps[cell] = 3;
            }
        }
    }
    table[N * N - 1] / ((N + N) as f64)
}

fn nudge_towards(ink: &Path, ref_p: &Path, steps: &[u8; N * N]) -> Option<Nudge> {
    let mut pairs: Vec<(usize, usize)> = Vec::with_capacity(N * 2);
    let (mut i, mut j) = (N - 1, N - 1);
    loop {
        if ink.s[i] >= 0 && ref_p.s[j] >= 0 {
            pairs.push((i, j));
        }
        let step = steps[i * N + j];
        if step == 0 {
            break;
        }
        if step != 3 {
            i -= 1;
        }
        if step != 2 {
            j -= 1;
        }
    }
    let n = pairs.len();
    if n < 6 {
        return None;
    }
    let nf = n as f64;
    let (mut cx, mut cy, mut rx, mut ry) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    for &(pi, pj) in &pairs {
        cx += ink.x[pi] as f64 / nf;
        cy += ink.y[pi] as f64 / nf;
        rx += ref_p.x[pj] as f64 / nf;
        ry += ref_p.y[pj] as f64 / nf;
    }
    let (mut xx, mut yy, mut x_x, mut y_y, mut x_y, mut y_x, mut xy) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
    for &(pi, pj) in &pairs {
        let x = ink.x[pi] as f64 - cx;
        let y = ink.y[pi] as f64 - cy;
        let gx = ref_p.x[pj] as f64 - rx;
        let gy = ref_p.y[pj] as f64 - ry;
        xx += x * x;
        yy += y * y;
        x_x += x * gx;
        y_y += y * gy;
        x_y += x * gy;
        y_x += y * gx;
        xy += x * y;
    }
    let hold_s = 0.06 * nf;
    let hold_h = 0.1 * nf;
    let sx = ((x_x + hold_s) / (xx + hold_s)).clamp(0.75, 1.35);
    let sy = ((y_y + hold_s) / (yy + hold_s)).clamp(0.75, 1.35);
    Some(Nudge {
        cx,
        cy,
        sx,
        sy,
        tx: ((rx - cx) * 0.85).clamp(-0.14, 0.14),
        ty: ((ry - cy) * 0.85).clamp(-0.14, 0.14),
        hx: ((y_x - sx * xy) / (yy + hold_h)).clamp(-0.25, 0.25),
        hy: ((x_y - sy * xy) / (xx + hold_h)).clamp(-0.3, 0.3),
    })
}

fn apply_nudge(strokes: &[Vec<Pt>], t: &Nudge) -> Vec<Vec<Pt>> {
    strokes
        .iter()
        .map(|st| {
            st.iter()
                .map(|&[px, py]| {
                    let x = px - t.cx;
                    let y = py - t.cy;
                    [t.cx + t.tx + t.sx * x + t.hx * y, t.cy + t.ty + t.sy * y + t.hy * x]
                })
                .collect()
        })
        .collect()
}

fn plain_fit(ink: &Shape, ref_s: &Shape, table: &mut [f64; N * N], steps: &mut [u8; N * N]) -> (Fit, bool) {
    let as_written = dtw(&ink.path, &ref_s.path, table, steps);
    let (sorted_strokes, turned, changed) = canonicalize(&ink.strokes, &ink.samples, &ref_s.samples);
    let mut better = false;
    let mut sorted_path: Option<Path> = None;
    let mut as_sorted = as_written;
    let mut steps_match_fit = true;
    if changed {
        let sp = to_path(&sorted_strokes);
        as_sorted = dtw(&sp, &ref_s.path, table, steps);
        better = as_sorted + REORDER_PENALTY < as_written;
        steps_match_fit = better;
        sorted_path = Some(sp);
    }
    let d8 = if better && turned { dir_map_d8(&sorted_strokes) } else { ink.d8 };
    let dc = dir_cost(&d8, &ref_s.d8);
    let aligned = (if better { as_sorted } else { as_written }) + dc;
    let cost = (if better { as_sorted + REORDER_PENALTY } else { as_written }) + dc;
    let fit = Fit {
        plain: aligned,
        cost,
        aligned,
        strokes: if better { sorted_strokes } else { ink.strokes.clone() },
        path: if better { sorted_path.unwrap() } else { ink.path.clone() },
        changed: better && changed,
    };
    (fit, steps_match_fit)
}

fn nudged_fit(
    start: Fit,
    mut steps_valid: bool,
    ref_s: &Shape,
    table: &mut [f64; N * N],
    steps: &mut [u8; N * N],
) -> Fit {
    let mut best = start.clone();
    let mut strokes = start.strokes;
    let mut path = start.path;
    let mut changed = start.changed;
    let (mut tx, mut ty, mut sx, mut sy, mut hx, mut hy) = (0.0, 0.0, 1.0, 1.0, 0.0, 0.0);
    for round in 0..2 {
        if !steps_valid {
            dtw(&path, &ref_s.path, table, steps);
        }
        let Some(t) = nudge_towards(&path, &ref_s.path, steps) else {
            break;
        };
        strokes = apply_nudge(&strokes, &t);
        path = to_path(&strokes);
        let mut cost = dtw(&path, &ref_s.path, table, steps);
        steps_valid = true;
        if round == 0 {
            let samp: Vec<Sampled> = strokes.iter().map(|s| sample_stroke(s)).collect();
            let (again_strokes, _, again_changed) = canonicalize(&strokes, &samp, &ref_s.samples);
            if again_changed {
                let again_path = to_path(&again_strokes);
                let again_cost = dtw(&again_path, &ref_s.path, table, steps);
                if again_cost + REORDER_PENALTY < cost + if changed { REORDER_PENALTY } else { 0.0 } {
                    strokes = again_strokes;
                    path = again_path;
                    cost = again_cost;
                    changed = true;
                    steps_valid = true;
                } else {
                    steps_valid = false;
                }
            }
        }
        tx += t.tx;
        ty += t.ty;
        sx *= t.sx;
        sy *= t.sy;
        hx += t.hx;
        hy += t.hy;
        let aligned = cost + dir_cost(&dir_map_d8(&strokes), &ref_s.d8);
        let paid = aligned
            + if changed { REORDER_PENALTY } else { 0.0 }
            + 0.25 * (tx * tx + ty * ty)
            + 0.14 * ((sx - 1.0) * (sx - 1.0) + (sy - 1.0) * (sy - 1.0))
            + 0.1 * (hx * hx + hy * hy);
        if paid < best.cost {
            best = Fit {
                plain: start.plain,
                cost: paid,
                aligned,
                strokes: strokes.clone(),
                path: path.clone(),
                changed,
            };
        }
    }
    let cloud = ink_cloud(&best.strokes);
    best.cost += CHAMFER_WEIGHT * ink_chamfer(&cloud, ref_s.cloud.as_ref().unwrap());
    best
}

struct FlatPts {
    x: Vec<f32>,
    y: Vec<f32>,
    ux: Vec<f32>,
    uy: Vec<f32>,
    short: Vec<u8>,
    off: Vec<usize>,
    len: Vec<f64>,
}

fn flat_ink_points(strokes: &[Vec<Pt>]) -> FlatPts {
    let mut off = Vec::with_capacity(strokes.len() + 1);
    let mut lens = Vec::with_capacity(strokes.len());
    let mut x = Vec::with_capacity(256);
    let mut y = Vec::with_capacity(256);
    let mut ux = Vec::with_capacity(256);
    let mut uy = Vec::with_capacity(256);
    let mut short = Vec::with_capacity(256);

    for st in strokes {
        off.push(x.len());
        let mut len = 0.0f64;
        for i in 1..st.len() {
            len += dist(st[i - 1], st[i]);
        }
        lens.push(len);
        let sh = if len < SHORT_STROKE { 1u8 } else { 0u8 };
        if st.len() == 1 {
            x.push(st[0][0] as f32);
            y.push(st[0][1] as f32);
            ux.push(0.0);
            uy.push(0.0);
            short.push(sh);
            continue;
        }
        for i in 1..st.len() {
            let [x0, y0] = st[i - 1];
            let dx = st[i][0] - x0;
            let dy = st[i][1] - y0;
            let d = (dx * dx + dy * dy).sqrt();
            if d < 1e-6 {
                continue;
            }
            let n = (d / 0.04).ceil() as usize;
            let inv_n = 1.0 / (n as f64);
            let (dux, duy) = ((dx / d) as f32, (dy / d) as f32);
            for t in 0..n {
                let f = (t as f64 + 0.5) * inv_n;
                x.push((x0 + dx * f) as f32);
                y.push((y0 + dy * f) as f32);
                ux.push(dux);
                uy.push(duy);
                short.push(sh);
            }
        }
    }
    off.push(x.len());
    FlatPts { x, y, ux, uy, short, off, len: lens }
}

fn coverage(ink: &[Vec<Pt>], ref_st: &[Vec<Pt>]) -> Vec<(f64, f64)> {
    let r = flat_ink_points(ref_st);
    let inp = flat_ink_points(ink);
    let n_ref = ref_st.len();
    let mut hit = vec![0u8; r.x.len()];
    let mut near_idx: Vec<usize> = Vec::with_capacity(64);
    let mut best_near: Vec<usize> = Vec::with_capacity(64);

    for pi in 0..inp.x.len() {
        let (px, py, pux, puy, psh) = (
            inp.x[pi] as f64,
            inp.y[pi] as f64,
            inp.ux[pi] as f64,
            inp.uy[pi] as f64,
            inp.short[pi] != 0,
        );
        let mut best = REACH + 0.06;
        best_near.clear();
        for si in 0..n_ref {
            let (a, b) = (r.off[si], r.off[si + 1]);
            let mut closest = f64::INFINITY;
            near_idx.clear();
            for qi in a..b {
                let dx = px - r.x[qi] as f64;
                let dy = py - r.y[qi] as f64;
                let d2 = dx * dx + dy * dy;
                if d2 >= REACH_SQ {
                    continue;
                }
                let along = (pux * r.ux[qi] as f64 + puy * r.uy[qi] as f64).abs();
                let thresh = if psh || r.short[qi] != 0 { 0.3 } else { 0.55 };
                if along < thresh {
                    continue;
                }
                near_idx.push(qi);
                let c = d2.sqrt() + 0.12 * (1.0 - along);
                if c < closest {
                    closest = c;
                }
            }
            if closest < best {
                best = closest;
                best_near.clear();
                best_near.extend_from_slice(&near_idx);
            }
        }
        for &qi in &best_near {
            hit[qi] = 1;
        }
    }

    let mut out = Vec::with_capacity(n_ref);
    for si in 0..n_ref {
        let (a, b) = (r.off[si], r.off[si + 1]);
        let count = b - a;
        let covered = if count == 0 {
            1.0
        } else {
            let mut sum = 0usize;
            for qi in a..b {
                sum += hit[qi] as usize;
            }
            (sum as f64) / (count as f64)
        };
        out.push((covered, r.len[si]));
    }
    out
}

fn without(strokes: &[Vec<Pt>], k: usize) -> Vec<Vec<Pt>> {
    strokes.iter().enumerate().filter(|&(i, _)| i != k).map(|(_, s)| s.clone()).collect()
}

fn part_fit(ink: &Shape, medians: &[Vec<Pt>], table: &mut [f64; N * N], steps: &mut [u8; N * N]) -> f64 {
    let sh = shape_of(normalize(medians, false), false);
    plain_fit(ink, &sh, table, steps).0.cost
}

// =========================================================================
// Exported WASM Geometry API
// =========================================================================

#[no_mangle]
pub unsafe extern "C" fn geom_has_ref(cp: u32) -> i32 {
    if state_mut().refs.contains_key(&cp) { 1 } else { 0 }
}

#[no_mangle]
pub unsafe extern "C" fn geom_set_ref(cp: u32, xy_ptr: *const f32, off_ptr: *const i32, n_strokes: usize) {
    let raw_medians = unpack_strokes(xy_ptr, off_ptr, n_strokes);
    let norm = normalize(&raw_medians, false);
    let shape = shape_of(norm, true);
    state_mut().refs.insert(cp, RefEntry { raw_medians, shape });
}

#[no_mangle]
pub unsafe extern "C" fn geom_set_ink(xy_ptr: *const f32, off_ptr: *const i32, n_strokes: usize) {
    let raw = unpack_strokes(xy_ptr, off_ptr, n_strokes);
    let norm = normalize(&raw, true);
    let st = state_mut();
    st.ink = Some(shape_of(norm, false));
    st.fits.clear();
}

/// Runs plainFit + nudgedFit of current ink against cached ref(cp).
/// Writes [plain, cost, aligned] to out_ptr[0..3]. Returns 1 on success, 0 if missing.
#[no_mangle]
pub unsafe extern "C" fn geom_fit_char(cp: u32, out_ptr: *mut f64) -> i32 {
    let st = state_mut();
    let Some(ink) = st.ink.as_ref() else { return 0; };
    if let Some(cached) = st.fits.get(&cp) {
        *out_ptr = cached.plain;
        *out_ptr.add(1) = cached.cost;
        *out_ptr.add(2) = cached.aligned;
        return 1;
    }
    let Some(entry) = st.refs.get(&cp) else { return 0; };
    let (pf, steps_ok) = plain_fit(ink, &entry.shape, &mut st.dtw_table, &mut st.dtw_steps);
    let nf = nudged_fit(pf, steps_ok, &entry.shape, &mut st.dtw_table, &mut st.dtw_steps);
    *out_ptr = nf.plain;
    *out_ptr.add(1) = nf.cost;
    *out_ptr.add(2) = nf.aligned;
    st.fits.insert(cp, nf);
    1
}

/// Runs coverage + missesStroke for current ink + cached fit(cp).
#[no_mangle]
pub unsafe extern "C" fn geom_misses_stroke(cp: u32, strict: i32) -> i32 {
    let st = state_mut();
    let Some(ink) = st.ink.as_ref() else { return 0; };
    let Some(entry) = st.refs.get(&cp) else { return 0; };
    let Some(fit) = st.fits.get(&cp) else { return 0; };
    let meds = &entry.raw_medians;
    let whole = &entry.shape.strokes;
    if meds.len() <= 1 || fit.plain < EXACT {
        return 0;
    }
    let last = meds.len() - 1;
    let strict_b = strict != 0;
    let mut d8_cache: Option<[f32; 512]> = None;
    let dtw_table = &mut st.dtw_table;
    let dtw_steps = &mut st.dtw_steps;

    let cover = coverage(&fit.strokes, whole);
    let two_thresh = if strict_b { 0.92 } else { 0.89 };
    // Ink with the full count can't be two short unless two strokes were broken.
    if ink.strokes.len() < meds.len() && last >= 3 && cover[last].0.min(cover[last - 1].0) < 0.85 {
        let a2 = part_fit(ink, &meds[..meds.len() - 2], dtw_table, dtw_steps) / fit.plain;
        if a2 < two_thresh {
            return 1;
        }
        let d8 = d8_cache.get_or_insert_with(|| dir_map_d8(&fit.strokes));
        let part = &whole[..whole.len() - 2];
        let b2 = (dtw(&fit.path, &to_path(part), dtw_table, dtw_steps) + dir_cost(d8, &dir_map_d8(part)))
            / fit.aligned.max(EXACT);
        if b2 < two_thresh {
            return 1;
        }
    }
    let missing_len = if strict_b { 0.22 } else { 0.30 };
    let last_ratio = if strict_b { 0.95 } else { 0.92 };
    let last_cov = if strict_b { 0.42 } else { 0.32 };

    for k in 0..meds.len() {
        let (covered, len) = cover[k];
        if covered >= 0.85 {
            continue;
        }
        let a = part_fit(ink, &without(meds, k), dtw_table, dtw_steps) / fit.plain;
        if a < 0.72 {
            return 1;
        }
        let need_b = (a < 0.85 && covered < 0.65)
            || (covered == 0.0 && len >= missing_len && a < 0.94)
            || (k == last && ((a < last_ratio && covered < 0.85) || covered < last_cov));
        if !need_b {
            continue;
        }
        let d8 = d8_cache.get_or_insert_with(|| dir_map_d8(&fit.strokes));
        let wpart = without(whole, k);
        let b = (dtw(&fit.path, &to_path(&wpart), dtw_table, dtw_steps) + dir_cost(d8, &dir_map_d8(&wpart)))
            / fit.aligned.max(EXACT);
        if a < 0.85 && b < 0.88 && covered < 0.65 {
            return 1;
        }
        if covered == 0.0 && len >= missing_len && a < 0.94 && b < 0.95 {
            return 1;
        }
        if k == last
            && ((a < last_ratio && b < last_ratio && covered < 0.85)
                || (covered < last_cov && a.min(b) < 0.98))
        {
            return 1;
        }
    }
    0
}

/// Runs the `!close` incomplete check: any leave-one-out part fits better than `thresh`.
#[no_mangle]
pub unsafe extern "C" fn geom_has_better_part(cp: u32, thresh: f64) -> i32 {
    let st = state_mut();
    let Some(ink) = st.ink.as_ref() else { return 0; };
    let Some(entry) = st.refs.get(&cp) else { return 0; };
    let meds = &entry.raw_medians;
    if meds.len() <= 1 {
        return 0;
    }
    for k in 0..meds.len() {
        if part_fit(ink, &without(meds, k), &mut st.dtw_table, &mut st.dtw_steps) < thresh {
            return 1;
        }
    }
    0
}

/// Runs `looksFinished` for current ink (must call `geom_set_ink` first or pass matching ink).
#[no_mangle]
pub unsafe extern "C" fn geom_looks_finished(cp: u32) -> i32 {
    let st = state_mut();
    let Some(ink) = st.ink.as_ref() else { return 0; };
    let Some(entry) = st.refs.get(&cp) else { return 0; };
    let meds = &entry.raw_medians;
    if meds.len() < 2 {
        return 1;
    }
    let whole = part_fit(ink, meds, &mut st.dtw_table, &mut st.dtw_steps);
    if whole < EXACT {
        return 1;
    }
    let limit = whole * FINISHED_FIT;
    for k in 0..meds.len() {
        if part_fit(ink, &without(meds, k), &mut st.dtw_table, &mut st.dtw_steps) < limit {
            return 0;
        }
    }
    if meds.len() >= 4
        && part_fit(ink, &meds[..meds.len() - 2], &mut st.dtw_table, &mut st.dtw_steps) < limit
    {
        return 0;
    }
    1
}
