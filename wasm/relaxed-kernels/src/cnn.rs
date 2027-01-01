use core::arch::wasm32::*;

const SZ: usize = 48;
const PLANE: usize = SZ * SZ;

#[inline(always)]
fn hardswish_scalar(x: f32) -> f32 {
    let t = (x + 3.0).clamp(0.0, 6.0);
    x * t * (1.0 / 6.0)
}

#[inline(always)]
unsafe fn hardswish_vec(v: v128, c0: v128, c3: v128, c6: v128, c_inv6: v128) -> v128 {
    let t = f32x4_min(f32x4_max(f32x4_add(v, c3), c0), c6);
    f32x4_mul(f32x4_mul(v, t), c_inv6)
}

#[inline(always)]
unsafe fn hsum_i32_to_f32(v: v128) -> f32 {
    let s = i32x4_extract_lane::<0>(v)
        .wrapping_add(i32x4_extract_lane::<1>(v))
        .wrapping_add(i32x4_extract_lane::<2>(v))
        .wrapping_add(i32x4_extract_lane::<3>(v));
    s as f32
}

/// Stem: Conv3x3(7 -> 40, s=2, p=1) CHW (7, 48, 48) -> NHWC (24, 24, 40) + Hardswish.
/// Weights are pre-transposed to (63, 40) f32. Skips zero input pixels (sparse ink!).
#[no_mangle]
pub unsafe extern "C" fn stem(
    in_ptr: *const f32,
    w_ptr: *const f32,
    b_ptr: *const f32,
    out_ptr: *mut f32,
) {
    let c0 = f32x4_splat(0.0);
    let c3 = f32x4_splat(3.0);
    let c6 = f32x4_splat(6.0);
    let c_inv6 = f32x4_splat(1.0 / 6.0);

    let b0 = v128_load(b_ptr as *const v128);
    let b1 = v128_load(b_ptr.add(4) as *const v128);
    let b2 = v128_load(b_ptr.add(8) as *const v128);
    let b3 = v128_load(b_ptr.add(12) as *const v128);
    let b4 = v128_load(b_ptr.add(16) as *const v128);
    let b5 = v128_load(b_ptr.add(20) as *const v128);
    let b6 = v128_load(b_ptr.add(24) as *const v128);
    let b7 = v128_load(b_ptr.add(28) as *const v128);
    let b8 = v128_load(b_ptr.add(32) as *const v128);
    let b9 = v128_load(b_ptr.add(36) as *const v128);

    let mut dst = out_ptr;
    for oy in 0..24isize {
        let iy0 = oy * 2 - 1;
        let ky_min = if iy0 < 0 { 1 } else { 0 };
        let ky_max = if iy0 + 2 >= SZ as isize { 1 } else { 2 };
        for ox in 0..24isize {
            let ix0 = ox * 2 - 1;
            let kx_min = if ix0 < 0 { 1 } else { 0 };
            let kx_max = if ix0 + 2 >= SZ as isize { 1 } else { 2 };

            let (mut a0, mut a1, mut a2, mut a3, mut a4) = (b0, b1, b2, b3, b4);
            let (mut a5, mut a6, mut a7, mut a8, mut a9) = (b5, b6, b7, b8, b9);

            for ci in 0..7usize {
                let ci_in = in_ptr.add(ci * PLANE);
                let ci_k = ci * 9;
                for ky in ky_min..=ky_max {
                    let row_in = ci_in.add(((iy0 + ky) as usize) * SZ);
                    let ky_k = ci_k + (ky as usize) * 3;
                    for kx in kx_min..=kx_max {
                        let v = *row_in.add((ix0 + kx) as usize);
                        if v == 0.0 {
                            continue;
                        }
                        let vv = f32x4_splat(v);
                        let wt = w_ptr.add((ky_k + kx as usize) * 40);
                        a0 = f32x4_add(a0, f32x4_mul(vv, v128_load(wt as *const v128)));
                        a1 = f32x4_add(a1, f32x4_mul(vv, v128_load(wt.add(4) as *const v128)));
                        a2 = f32x4_add(a2, f32x4_mul(vv, v128_load(wt.add(8) as *const v128)));
                        a3 = f32x4_add(a3, f32x4_mul(vv, v128_load(wt.add(12) as *const v128)));
                        a4 = f32x4_add(a4, f32x4_mul(vv, v128_load(wt.add(16) as *const v128)));
                        a5 = f32x4_add(a5, f32x4_mul(vv, v128_load(wt.add(20) as *const v128)));
                        a6 = f32x4_add(a6, f32x4_mul(vv, v128_load(wt.add(24) as *const v128)));
                        a7 = f32x4_add(a7, f32x4_mul(vv, v128_load(wt.add(28) as *const v128)));
                        a8 = f32x4_add(a8, f32x4_mul(vv, v128_load(wt.add(32) as *const v128)));
                        a9 = f32x4_add(a9, f32x4_mul(vv, v128_load(wt.add(36) as *const v128)));
                    }
                }
            }

            v128_store(dst as *mut v128, hardswish_vec(a0, c0, c3, c6, c_inv6));
            v128_store(dst.add(4) as *mut v128, hardswish_vec(a1, c0, c3, c6, c_inv6));
            v128_store(dst.add(8) as *mut v128, hardswish_vec(a2, c0, c3, c6, c_inv6));
            v128_store(dst.add(12) as *mut v128, hardswish_vec(a3, c0, c3, c6, c_inv6));
            v128_store(dst.add(16) as *mut v128, hardswish_vec(a4, c0, c3, c6, c_inv6));
            v128_store(dst.add(20) as *mut v128, hardswish_vec(a5, c0, c3, c6, c_inv6));
            v128_store(dst.add(24) as *mut v128, hardswish_vec(a6, c0, c3, c6, c_inv6));
            v128_store(dst.add(28) as *mut v128, hardswish_vec(a7, c0, c3, c6, c_inv6));
            v128_store(dst.add(32) as *mut v128, hardswish_vec(a8, c0, c3, c6, c_inv6));
            v128_store(dst.add(36) as *mut v128, hardswish_vec(a9, c0, c3, c6, c_inv6));
            dst = dst.add(40);
        }
    }
}

/// Depthwise 3x3 conv (NHWC, p=1) + bias + Hardswish using (9, C) KHWC weights.
/// Assumes C is a multiple of 8 (all layers: 40, 80, 160, 320, 768).
#[no_mangle]
pub unsafe extern "C" fn dw3x3(
    in_ptr: *const f32,
    w_ptr: *const f32,
    b_ptr: *const f32,
    out_ptr: *mut f32,
    h: usize,
    w: usize,
    c: usize,
    stride: usize,
) {
    let c0 = f32x4_splat(0.0);
    let c3 = f32x4_splat(3.0);
    let c6 = f32x4_splat(6.0);
    let c_inv6 = f32x4_splat(1.0 / 6.0);

    let oh = if stride == 2 { (h + 1) >> 1 } else { h };
    let ow = if stride == 2 { (w + 1) >> 1 } else { w };
    let mut dst = out_ptr;

    for oy in 0..oh {
        let iy0 = (oy * stride) as isize - 1;
        let ky_min = if iy0 < 0 { 1 } else { 0 };
        let ky_max = if iy0 + 2 >= h as isize { 1 } else { 2 };
        for ox in 0..ow {
            let ix0 = (ox * stride) as isize - 1;
            let kx_min = if ix0 < 0 { 1 } else { 0 };
            let kx_max = if ix0 + 2 >= w as isize { 1 } else { 2 };

            let mut ch = 0;
            while ch < c {
                v128_store(dst.add(ch) as *mut v128, v128_load(b_ptr.add(ch) as *const v128));
                v128_store(dst.add(ch + 4) as *mut v128, v128_load(b_ptr.add(ch + 4) as *const v128));
                ch += 8;
            }
            for ky in ky_min..=ky_max {
                let i_row = ((iy0 + ky) as usize) * w;
                let k_row = (ky as usize) * 3;
                for kx in kx_min..=kx_max {
                    let src = in_ptr.add((i_row + (ix0 + kx) as usize) * c);
                    let wt = w_ptr.add((k_row + kx as usize) * c);
                    let mut ch = 0;
                    while ch < c {
                        let d0 = v128_load(dst.add(ch) as *const v128);
                        let s0 = v128_load(src.add(ch) as *const v128);
                        let w0 = v128_load(wt.add(ch) as *const v128);
                        v128_store(dst.add(ch) as *mut v128, f32x4_add(d0, f32x4_mul(s0, w0)));

                        let d1 = v128_load(dst.add(ch + 4) as *const v128);
                        let s1 = v128_load(src.add(ch + 4) as *const v128);
                        let w1 = v128_load(wt.add(ch + 4) as *const v128);
                        v128_store(dst.add(ch + 4) as *mut v128, f32x4_add(d1, f32x4_mul(s1, w1)));
                        ch += 8;
                    }
                }
            }
            let mut ch = 0;
            while ch < c {
                let v0 = v128_load(dst.add(ch) as *const v128);
                let v1 = v128_load(dst.add(ch + 4) as *const v128);
                v128_store(dst.add(ch) as *mut v128, hardswish_vec(v0, c0, c3, c6, c_inv6));
                v128_store(dst.add(ch + 4) as *mut v128, hardswish_vec(v1, c0, c3, c6, c_inv6));
                ch += 8;
            }
            dst = dst.add(c);
        }
    }
}

/// Nine-palace head on (3, 3, C) -> [hardswish(dw3x3(in)), mean(in)] of length 2*C.
#[no_mangle]
pub unsafe extern "C" fn np_head(
    in_ptr: *const f32,
    w_ptr: *const f32,
    b_ptr: *const f32,
    out_ptr: *mut f32,
    c: usize,
) {
    let c0 = f32x4_splat(0.0);
    let c3 = f32x4_splat(3.0);
    let c6 = f32x4_splat(6.0);
    let c_inv6 = f32x4_splat(1.0 / 6.0);
    let c_inv9 = f32x4_splat(1.0 / 9.0);

    let mut ch = 0;
    while ch < c {
        let mut conv = v128_load(b_ptr.add(ch) as *const v128);
        let mut mean = c0;
        for k in 0..9usize {
            let off = k * c + ch;
            let vv = v128_load(in_ptr.add(off) as *const v128);
            let ww = v128_load(w_ptr.add(off) as *const v128);
            conv = f32x4_add(conv, f32x4_mul(vv, ww));
            mean = f32x4_add(mean, vv);
        }
        v128_store(out_ptr.add(ch) as *mut v128, hardswish_vec(conv, c0, c3, c6, c_inv6));
        v128_store(out_ptr.add(c + ch) as *mut v128, f32x4_mul(mean, c_inv9));
        ch += 4;
    }
}

#[inline(always)]
unsafe fn apply_act_store(out_ptr: *mut f32, res_ptr: *const f32, mut sum: f32, act: i32) {
    if act == 1 {
        sum = hardswish_scalar(sum);
    } else if act == 2 {
        sum += *res_ptr;
    }
    *out_ptr = sum;
}

/// Relaxed SIMD pointwise/linear kernel: 7-bit asymmetric activations [0..127] x raw int8 weights
/// via `i32x4_relaxed_dot_i8x16_i7x16_add` (16 MACs + accumulate in one instruction!).
#[cfg(feature = "rsimd")]
#[no_mangle]
pub unsafe extern "C" fn pw_rsimd(
    in_ptr: *const f32,
    q_ptr: *const i8,
    s_ptr: *const f32,
    b_ptr: *const f32,
    sw_ptr: *const f32,
    out_ptr: *mut f32,
    res_ptr: *const f32,
    q_u7_ptr: *mut u8,
    q_scale_ptr: *mut f32,
    q_min_ptr: *mut f32,
    n: usize,
    cin: usize,
    cin_pad: usize,
    cout: usize,
    act: i32,
) {
    let zero = i32x4_splat(0);
    let v0f = f32x4_splat(0.0);
    let v127 = f32x4_splat(127.0);
    let cin16 = cin & !15;

    // Step A: Quantize in[0..n, 0..cin) f32 -> u7 [0..127] padded to cin_pad (% 16 == 0).
    for i in 0..n {
        let src = in_ptr.add(i * cin);
        let mut vmin = v128_load(src as *const v128);
        let mut vmax = vmin;
        let mut ci = 0;
        while ci < cin {
            let a = v128_load(src.add(ci) as *const v128);
            let b = v128_load(src.add(ci + 4) as *const v128);
            vmin = f32x4_min(vmin, a);
            vmax = f32x4_max(vmax, a);
            vmin = f32x4_min(vmin, b);
            vmax = f32x4_max(vmax, b);
            ci += 8;
        }
        let min_v = f32x4_extract_lane::<0>(vmin)
            .min(f32x4_extract_lane::<1>(vmin))
            .min(f32x4_extract_lane::<2>(vmin))
            .min(f32x4_extract_lane::<3>(vmin));
        let max_v = f32x4_extract_lane::<0>(vmax)
            .max(f32x4_extract_lane::<1>(vmax))
            .max(f32x4_extract_lane::<2>(vmax))
            .max(f32x4_extract_lane::<3>(vmax));

        *q_min_ptr.add(i) = min_v;
        let range = max_v - min_v;
        let inv_scale = if range > 1e-12 {
            *q_scale_ptr.add(i) = range * (1.0 / 127.0);
            127.0 / range
        } else {
            *q_scale_ptr.add(i) = 0.0;
            0.0
        };

        let vmin_s = f32x4_splat(min_v);
        let vinv_s = f32x4_splat(inv_scale);
        let qdst = q_u7_ptr.add(i * cin_pad);
        let mut ci = 0;
        while ci < cin16 {
            let q0 = i32x4_trunc_sat_f32x4(f32x4_min(
                f32x4_max(f32x4_nearest(f32x4_mul(f32x4_sub(v128_load(src.add(ci) as *const v128), vmin_s), vinv_s)), v0f),
                v127,
            ));
            let q1 = i32x4_trunc_sat_f32x4(f32x4_min(
                f32x4_max(f32x4_nearest(f32x4_mul(f32x4_sub(v128_load(src.add(ci + 4) as *const v128), vmin_s), vinv_s)), v0f),
                v127,
            ));
            let q2 = i32x4_trunc_sat_f32x4(f32x4_min(
                f32x4_max(f32x4_nearest(f32x4_mul(f32x4_sub(v128_load(src.add(ci + 8) as *const v128), vmin_s), vinv_s)), v0f),
                v127,
            ));
            let q3 = i32x4_trunc_sat_f32x4(f32x4_min(
                f32x4_max(f32x4_nearest(f32x4_mul(f32x4_sub(v128_load(src.add(ci + 12) as *const v128), vmin_s), vinv_s)), v0f),
                v127,
            ));
            let n0 = i16x8_narrow_i32x4(q0, q1);
            let n1 = i16x8_narrow_i32x4(q2, q3);
            v128_store(qdst.add(ci) as *mut v128, u8x16_narrow_i16x8(n0, n1));
            ci += 16;
        }
        if (cin & 8) != 0 {
            let q0 = i32x4_trunc_sat_f32x4(f32x4_min(
                f32x4_max(f32x4_nearest(f32x4_mul(f32x4_sub(v128_load(src.add(ci) as *const v128), vmin_s), vinv_s)), v0f),
                v127,
            ));
            let q1 = i32x4_trunc_sat_f32x4(f32x4_min(
                f32x4_max(f32x4_nearest(f32x4_mul(f32x4_sub(v128_load(src.add(ci + 4) as *const v128), vmin_s), vinv_s)), v0f),
                v127,
            ));
            let n0 = i16x8_narrow_i32x4(q0, q1);
            v128_store(qdst.add(ci) as *mut v128, u8x16_narrow_i16x8(n0, zero));
        }
    }

    // Step B1: N == 1 (head_fc, cls, comp single-char) -> 4-way co-tiling.
    if n == 1 {
        let in_sc = *q_scale_ptr;
        let in_mn = *q_min_ptr;
        let co4 = cout & !3;
        let mut co = 0;
        while co < co4 {
            let mut a0 = zero;
            let mut a1 = zero;
            let mut a2 = zero;
            let mut a3 = zero;
            let w0p = q_ptr.add(co * cin_pad);
            let w1p = q_ptr.add((co + 1) * cin_pad);
            let w2p = q_ptr.add((co + 2) * cin_pad);
            let w3p = q_ptr.add((co + 3) * cin_pad);
            let mut ci = 0;
            while ci < cin_pad {
                let x = v128_load(q_u7_ptr.add(ci) as *const v128);
                a0 = i32x4_relaxed_dot_i8x16_i7x16_add(v128_load(w0p.add(ci) as *const v128), x, a0);
                a1 = i32x4_relaxed_dot_i8x16_i7x16_add(v128_load(w1p.add(ci) as *const v128), x, a1);
                a2 = i32x4_relaxed_dot_i8x16_i7x16_add(v128_load(w2p.add(ci) as *const v128), x, a2);
                a3 = i32x4_relaxed_dot_i8x16_i7x16_add(v128_load(w3p.add(ci) as *const v128), x, a3);
                ci += 16;
            }
            for (k, acc) in [a0, a1, a2, a3].into_iter().enumerate() {
                let c = co + k;
                let sum = (hsum_i32_to_f32(acc) * in_sc + in_mn * *sw_ptr.add(c)) * *s_ptr.add(c) + *b_ptr.add(c);
                apply_act_store(out_ptr.add(c), res_ptr.add(c), sum, act);
            }
            co += 4;
        }
        while co < cout {
            let mut a0 = zero;
            let w0p = q_ptr.add(co * cin_pad);
            let mut ci = 0;
            while ci < cin_pad {
                let x = v128_load(q_u7_ptr.add(ci) as *const v128);
                a0 = i32x4_relaxed_dot_i8x16_i7x16_add(v128_load(w0p.add(ci) as *const v128), x, a0);
                ci += 16;
            }
            let sum = (hsum_i32_to_f32(a0) * in_sc + in_mn * *sw_ptr.add(co)) * *s_ptr.add(co) + *b_ptr.add(co);
            apply_act_store(out_ptr.add(co), res_ptr.add(co), sum, act);
            co += 1;
        }
        return;
    }

    // Step B2: N == 2 (Batch-2 head_fc, cls, comp) -> 4-way co x 2-way n tiling.
    if n == 2 {
        let in_sc0 = *q_scale_ptr;
        let in_sc1 = *q_scale_ptr.add(1);
        let in_mn0 = *q_min_ptr;
        let in_mn1 = *q_min_ptr.add(1);
        let x0p = q_u7_ptr;
        let x1p = q_u7_ptr.add(cin_pad);
        let co4 = cout & !3;
        let mut co = 0;
        while co < co4 {
            let (mut a00, mut a01, mut a10, mut a11) = (zero, zero, zero, zero);
            let (mut a20, mut a21, mut a30, mut a31) = (zero, zero, zero, zero);
            let w0p = q_ptr.add(co * cin_pad);
            let w1p = q_ptr.add((co + 1) * cin_pad);
            let w2p = q_ptr.add((co + 2) * cin_pad);
            let w3p = q_ptr.add((co + 3) * cin_pad);
            let mut ci = 0;
            while ci < cin_pad {
                let x0 = v128_load(x0p.add(ci) as *const v128);
                let x1 = v128_load(x1p.add(ci) as *const v128);
                let w0 = v128_load(w0p.add(ci) as *const v128);
                a00 = i32x4_relaxed_dot_i8x16_i7x16_add(w0, x0, a00);
                a01 = i32x4_relaxed_dot_i8x16_i7x16_add(w0, x1, a01);
                let w1 = v128_load(w1p.add(ci) as *const v128);
                a10 = i32x4_relaxed_dot_i8x16_i7x16_add(w1, x0, a10);
                a11 = i32x4_relaxed_dot_i8x16_i7x16_add(w1, x1, a11);
                let w2 = v128_load(w2p.add(ci) as *const v128);
                a20 = i32x4_relaxed_dot_i8x16_i7x16_add(w2, x0, a20);
                a21 = i32x4_relaxed_dot_i8x16_i7x16_add(w2, x1, a21);
                let w3 = v128_load(w3p.add(ci) as *const v128);
                a30 = i32x4_relaxed_dot_i8x16_i7x16_add(w3, x0, a30);
                a31 = i32x4_relaxed_dot_i8x16_i7x16_add(w3, x1, a31);
                ci += 16;
            }
            for (k, (acc0, acc1)) in [(a00, a01), (a10, a11), (a20, a21), (a30, a31)].into_iter().enumerate() {
                let c = co + k;
                let ws = *s_ptr.add(c);
                let wb = *b_ptr.add(c);
                let wsw = *sw_ptr.add(c);
                let s0 = (hsum_i32_to_f32(acc0) * in_sc0 + in_mn0 * wsw) * ws + wb;
                let s1 = (hsum_i32_to_f32(acc1) * in_sc1 + in_mn1 * wsw) * ws + wb;
                apply_act_store(out_ptr.add(c), res_ptr.add(c), s0, act);
                apply_act_store(out_ptr.add(cout + c), res_ptr.add(cout + c), s1, act);
            }
            co += 4;
        }
        while co < cout {
            let (mut a0, mut a1) = (zero, zero);
            let w0p = q_ptr.add(co * cin_pad);
            let mut ci = 0;
            while ci < cin_pad {
                let w0 = v128_load(w0p.add(ci) as *const v128);
                a0 = i32x4_relaxed_dot_i8x16_i7x16_add(w0, v128_load(x0p.add(ci) as *const v128), a0);
                a1 = i32x4_relaxed_dot_i8x16_i7x16_add(w0, v128_load(x1p.add(ci) as *const v128), a1);
                ci += 16;
            }
            let ws = *s_ptr.add(co);
            let wb = *b_ptr.add(co);
            let wsw = *sw_ptr.add(co);
            apply_act_store(out_ptr.add(co), res_ptr.add(co), (hsum_i32_to_f32(a0) * in_sc0 + in_mn0 * wsw) * ws + wb, act);
            apply_act_store(out_ptr.add(cout + co), res_ptr.add(cout + co), (hsum_i32_to_f32(a1) * in_sc1 + in_mn1 * wsw) * ws + wb, act);
            co += 1;
        }
        return;
    }

    // Step B3: All conv layers (N = 9, 18, 36, 72, 144; cout % 4 == 0) -> 4-way co x 3-way n tiling.
    let mut co = 0;
    while co < cout {
        let w0p = q_ptr.add(co * cin_pad);
        let w1p = q_ptr.add((co + 1) * cin_pad);
        let w2p = q_ptr.add((co + 2) * cin_pad);
        let w3p = q_ptr.add((co + 3) * cin_pad);
        let ws = [*s_ptr.add(co), *s_ptr.add(co + 1), *s_ptr.add(co + 2), *s_ptr.add(co + 3)];
        let wb = [*b_ptr.add(co), *b_ptr.add(co + 1), *b_ptr.add(co + 2), *b_ptr.add(co + 3)];
        let wsw = [*sw_ptr.add(co), *sw_ptr.add(co + 1), *sw_ptr.add(co + 2), *sw_ptr.add(co + 3)];

        let mut i = 0;
        while i < n {
            let x0p = q_u7_ptr.add(i * cin_pad);
            let x1p = q_u7_ptr.add((i + 1) * cin_pad);
            let x2p = q_u7_ptr.add((i + 2) * cin_pad);
            let (mut a00, mut a01, mut a02) = (zero, zero, zero);
            let (mut a10, mut a11, mut a12) = (zero, zero, zero);
            let (mut a20, mut a21, mut a22) = (zero, zero, zero);
            let (mut a30, mut a31, mut a32) = (zero, zero, zero);
            let mut ci = 0;
            while ci < cin_pad {
                let x0 = v128_load(x0p.add(ci) as *const v128);
                let x1 = v128_load(x1p.add(ci) as *const v128);
                let x2 = v128_load(x2p.add(ci) as *const v128);

                let w0 = v128_load(w0p.add(ci) as *const v128);
                a00 = i32x4_relaxed_dot_i8x16_i7x16_add(w0, x0, a00);
                a01 = i32x4_relaxed_dot_i8x16_i7x16_add(w0, x1, a01);
                a02 = i32x4_relaxed_dot_i8x16_i7x16_add(w0, x2, a02);

                let w1 = v128_load(w1p.add(ci) as *const v128);
                a10 = i32x4_relaxed_dot_i8x16_i7x16_add(w1, x0, a10);
                a11 = i32x4_relaxed_dot_i8x16_i7x16_add(w1, x1, a11);
                a12 = i32x4_relaxed_dot_i8x16_i7x16_add(w1, x2, a12);

                let w2 = v128_load(w2p.add(ci) as *const v128);
                a20 = i32x4_relaxed_dot_i8x16_i7x16_add(w2, x0, a20);
                a21 = i32x4_relaxed_dot_i8x16_i7x16_add(w2, x1, a21);
                a22 = i32x4_relaxed_dot_i8x16_i7x16_add(w2, x2, a22);

                let w3 = v128_load(w3p.add(ci) as *const v128);
                a30 = i32x4_relaxed_dot_i8x16_i7x16_add(w3, x0, a30);
                a31 = i32x4_relaxed_dot_i8x16_i7x16_add(w3, x1, a31);
                a32 = i32x4_relaxed_dot_i8x16_i7x16_add(w3, x2, a32);
                ci += 16;
            }
            let accs = [[a00, a10, a20, a30], [a01, a11, a21, a31], [a02, a12, a22, a32]];
            for p in 0..3 {
                let in_sc = *q_scale_ptr.add(i + p);
                let in_mn = *q_min_ptr.add(i + p);
                let base = (i + p) * cout + co;
                for k in 0..4 {
                    let sum = (hsum_i32_to_f32(accs[p][k]) * in_sc + in_mn * wsw[k]) * ws[k] + wb[k];
                    apply_act_store(out_ptr.add(base + k), res_ptr.add(base + k), sum, act);
                }
            }
            i += 3;
        }
        co += 4;
    }
}

/// Standard SIMD128 fallback pointwise/linear kernel (14-bit signed i16 activations x int8 weights).
#[cfg(feature = "simd128")]
#[no_mangle]
pub unsafe extern "C" fn pw_i16(
    in_ptr: *const f32,
    q_ptr: *const i8,
    s_ptr: *const f32,
    b_ptr: *const f32,
    out_ptr: *mut f32,
    res_ptr: *const f32,
    q_in_ptr: *mut i16,
    q_scale_ptr: *mut f32,
    n: usize,
    cin: usize,
    cout: usize,
    act: i32,
) {
    let zero = i32x4_splat(0);
    for i in 0..n {
        let src = in_ptr.add(i * cin);
        let mut vmax = f32x4_splat(0.0);
        let mut ci = 0;
        while ci < cin {
            vmax = f32x4_max(vmax, f32x4_abs(v128_load(src.add(ci) as *const v128)));
            vmax = f32x4_max(vmax, f32x4_abs(v128_load(src.add(ci + 4) as *const v128)));
            ci += 8;
        }
        let max_v = f32x4_extract_lane::<0>(vmax)
            .max(f32x4_extract_lane::<1>(vmax))
            .max(f32x4_extract_lane::<2>(vmax))
            .max(f32x4_extract_lane::<3>(vmax));
        let inv = if max_v > 1e-12 {
            *q_scale_ptr.add(i) = max_v * (1.0 / 16383.0);
            16383.0 / max_v
        } else {
            *q_scale_ptr.add(i) = 0.0;
            0.0
        };
        let vinv = f32x4_splat(inv);
        let dst = q_in_ptr.add(i * cin);
        let mut ci = 0;
        while ci < cin {
            let q0 = i32x4_trunc_sat_f32x4(f32x4_nearest(f32x4_mul(v128_load(src.add(ci) as *const v128), vinv)));
            let q1 = i32x4_trunc_sat_f32x4(f32x4_nearest(f32x4_mul(v128_load(src.add(ci + 4) as *const v128), vinv)));
            v128_store(dst.add(ci) as *mut v128, i16x8_narrow_i32x4(q0, q1));
            ci += 8;
        }
    }

    let cin16 = cin & !15;
    for co in 0..cout {
        let wrow = q_ptr.add(co * cin);
        let ws = *s_ptr.add(co);
        let wb = *b_ptr.add(co);
        for i in 0..n {
            let xrow = q_in_ptr.add(i * cin);
            let mut acc = zero;
            let mut ci = 0;
            while ci < cin16 {
                let w16 = v128_load(wrow.add(ci) as *const v128);
                let wl = i16x8_extend_low_i8x16(w16);
                let wh = i16x8_extend_high_i8x16(w16);
                acc = i32x4_add(acc, i32x4_dot_i16x8(wl, v128_load(xrow.add(ci) as *const v128)));
                acc = i32x4_add(acc, i32x4_dot_i16x8(wh, v128_load(xrow.add(ci + 8) as *const v128)));
                ci += 16;
            }
            if (cin & 8) != 0 {
                let wl = i16x8_load_extend_i8x8(wrow.add(ci));
                acc = i32x4_add(acc, i32x4_dot_i16x8(wl, v128_load(xrow.add(ci) as *const v128)));
            }
            let sum = hsum_i32_to_f32(acc) * *q_scale_ptr.add(i) * ws + wb;
            let dst = i * cout + co;
            apply_act_store(out_ptr.add(dst), res_ptr.add(dst), sum, act);
        }
    }
}
