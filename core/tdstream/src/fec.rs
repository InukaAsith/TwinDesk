// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Repair packets: Reed-Solomon over GF(256) with a Cauchy matrix. Any k of a block's k + m packets give
// the block back, so a lost packet is rebuilt here instead of asked for again (a round trip saved).

const POLY: u16 = 0x11d;

struct Tables {
    exp: [u8; 512],
    log: [u8; 256],
}

const fn tables() -> Tables {
    let mut t = Tables { exp: [0; 512], log: [0; 256] };
    let mut x: u16 = 1;
    let mut i = 0;
    while i < 255 {
        t.exp[i] = x as u8;
        t.exp[i + 255] = x as u8;
        t.log[x as usize] = i as u8;
        x <<= 1;
        if x & 0x100 != 0 {
            x ^= POLY;
        }
        i += 1;
    }
    t
}

static T: Tables = tables();

pub fn mul(a: u8, b: u8) -> u8 {
    if a == 0 || b == 0 {
        return 0;
    }
    T.exp[T.log[a as usize] as usize + T.log[b as usize] as usize]
}

fn inv(a: u8) -> u8 {
    debug_assert!(a != 0);
    T.exp[255 - T.log[a as usize] as usize]
}

/// Parity row `i`, data column `j`. Rows count down from 255 and columns up from 0, so while
/// k + m <= 256 they never meet and every square part of the matrix can be inverted.
fn coef(i: usize, j: usize) -> u8 {
    inv((255 - i) as u8 ^ j as u8)
}

/// dst ^= c * src (the shorter length).
pub fn mul_add(dst: &mut [u8], src: &[u8], c: u8) {
    if c == 0 {
        return;
    }
    let n = dst.len().min(src.len());
    let (dst, src) = (&mut dst[..n], &src[..n]);
    // c times each low and each high half-byte: what the vector shuffles look up.
    let mut lo = [0u8; 16];
    let mut hi = [0u8; 16];
    for i in 0..16u8 {
        lo[i as usize] = mul(c, i);
        hi[i as usize] = mul(c, i << 4);
    }
    #[cfg(target_arch = "x86_64")]
    // SAFETY: AVX2 was just checked; it stays inside n bytes.
    let done = if std::is_x86_feature_detected!("avx2") { unsafe { avx2(dst, src, &lo, &hi) } } else { 0 };
    #[cfg(target_arch = "aarch64")]
    // SAFETY: every aarch64 has NEON; it stays inside n bytes.
    let done = unsafe { neon(dst, src, &lo, &hi) };
    #[cfg(not(any(target_arch = "x86_64", target_arch = "aarch64")))]
    let done = 0;
    for i in done..n {
        dst[i] ^= lo[(src[i] & 15) as usize] ^ hi[(src[i] >> 4) as usize];
    }
}

#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "avx2")]
unsafe fn avx2(dst: &mut [u8], src: &[u8], lo: &[u8; 16], hi: &[u8; 16]) -> usize {
    use std::arch::x86_64::*;
    let l = _mm256_broadcastsi128_si256(_mm_loadu_si128(lo.as_ptr() as *const _));
    let h = _mm256_broadcastsi128_si256(_mm_loadu_si128(hi.as_ptr() as *const _));
    let mask = _mm256_set1_epi8(15);
    let mut i = 0;
    while i + 32 <= dst.len() {
        let s = _mm256_loadu_si256(src.as_ptr().add(i) as *const _);
        let d = _mm256_loadu_si256(dst.as_ptr().add(i) as *const _);
        let a = _mm256_shuffle_epi8(l, _mm256_and_si256(s, mask));
        let b = _mm256_shuffle_epi8(h, _mm256_and_si256(_mm256_srli_epi64(s, 4), mask));
        _mm256_storeu_si256(dst.as_mut_ptr().add(i) as *mut _, _mm256_xor_si256(d, _mm256_xor_si256(a, b)));
        i += 32;
    }
    i
}

#[cfg(target_arch = "aarch64")]
unsafe fn neon(dst: &mut [u8], src: &[u8], lo: &[u8; 16], hi: &[u8; 16]) -> usize {
    use std::arch::aarch64::*;
    let l = vld1q_u8(lo.as_ptr());
    let h = vld1q_u8(hi.as_ptr());
    let mask = vdupq_n_u8(15);
    let mut i = 0;
    while i + 16 <= dst.len() {
        let s = vld1q_u8(src.as_ptr().add(i));
        let d = vld1q_u8(dst.as_ptr().add(i));
        let a = vqtbl1q_u8(l, vandq_u8(s, mask));
        let b = vqtbl1q_u8(h, vshrq_n_u8::<4>(s));
        vst1q_u8(dst.as_mut_ptr().add(i), veorq_u8(d, veorq_u8(a, b)));
        i += 16;
    }
    i
}

/// m repair shards for the data shards (all of one size).
pub fn encode(data: &[&[u8]], m: usize) -> Vec<Vec<u8>> {
    let size = data.first().map_or(0, |d| d.len());
    (0..m)
        .map(|i| {
            let mut out = vec![0u8; size];
            for (j, d) in data.iter().enumerate() {
                mul_add(&mut out, d, coef(i, j));
            }
            out
        })
        .collect()
}

/// Fills in the missing data shards (0..k) from the repair shards (k..). False: too few of them.
pub fn decode(shards: &mut [Option<Vec<u8>>], k: usize) -> bool {
    let missing: Vec<usize> = (0..k).filter(|&j| shards[j].is_none()).collect();
    if missing.is_empty() {
        return true;
    }
    let rows: Vec<usize> = (k..shards.len()).filter(|&i| shards[i].is_some()).take(missing.len()).collect();
    if rows.len() < missing.len() {
        return false;
    }
    let e = missing.len();
    // What the repair shards say about the missing ones alone.
    let mut rhs: Vec<Vec<u8>> = Vec::with_capacity(e);
    for &r in &rows {
        let mut s = shards[r].clone().expect("checked");
        for (j, d) in shards[..k].iter().enumerate() {
            if let Some(d) = d {
                mul_add(&mut s, d, coef(r - k, j));
            }
        }
        rhs.push(s);
    }
    let mut a: Vec<Vec<u8>> = rows.iter().map(|&r| missing.iter().map(|&j| coef(r - k, j)).collect()).collect();
    // Gauss-Jordan. A Cauchy matrix has no zero pivot at first, but one can come up on the way.
    for c in 0..e {
        let Some(p) = (c..e).find(|&r| a[r][c] != 0) else { return false };
        a.swap(c, p);
        rhs.swap(c, p);
        let f = inv(a[c][c]);
        for v in a[c].iter_mut() {
            *v = mul(*v, f);
        }
        let mut row = vec![0u8; rhs[c].len()];
        mul_add(&mut row, &rhs[c], f);
        rhs[c] = row;
        for r in 0..e {
            let g = a[r][c];
            if r == c || g == 0 {
                continue;
            }
            let (pa, pr) = (a[c].clone(), std::mem::take(&mut rhs[c]));
            for (x, y) in a[r].iter_mut().zip(&pa) {
                *x ^= mul(g, *y);
            }
            mul_add(&mut rhs[r], &pr, g);
            rhs[c] = pr;
        }
    }
    for (s, &j) in rhs.into_iter().zip(&missing) {
        shards[j] = Some(s);
    }
    true
}

/// How many repair packets a block of k needs, so that with a loss of p it fails less often than `target`.
pub fn repair(k: usize, p: f64, target: f64) -> usize {
    let most = (k / 2 + 2).min(255 - k.min(254));
    if p <= 0.0 {
        return 0;
    }
    let p = p.min(0.5);
    for m in 0..most {
        // P(at most m of k + m lost)
        let n = k + m;
        let mut term = (1.0 - p).powi(n as i32);
        let mut sum = term;
        for i in 1..=m {
            term *= (n - i + 1) as f64 / i as f64 * p / (1.0 - p);
            sum += term;
        }
        if 1.0 - sum < target {
            return m;
        }
    }
    most
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn any_k_of_the_block_give_it_back() {
        let mut seed = 7u32;
        let mut rnd = move || {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            seed >> 8
        };
        for &(k, m) in &[(1usize, 1usize), (2, 2), (17, 5), (100, 30), (200, 55)] {
            let data: Vec<Vec<u8>> = (0..k).map(|_| (0..1144).map(|_| rnd() as u8).collect()).collect();
            let refs: Vec<&[u8]> = data.iter().map(|d| &d[..]).collect();
            let par = encode(&refs, m);
            for _ in 0..8 {
                let mut s: Vec<Option<Vec<u8>>> = data.iter().chain(&par).cloned().map(Some).collect();
                let mut gone = 0;
                while gone < m {
                    let i = rnd() as usize % (k + m);
                    if s[i].take().is_some() {
                        gone += 1;
                    }
                }
                assert!(decode(&mut s, k));
                for (a, b) in s[..k].iter().zip(&data) {
                    assert_eq!(a.as_ref().unwrap(), b);
                }
                // One more lost than there are repairs, and it says so.
                let mut s: Vec<Option<Vec<u8>>> = data.iter().chain(&par).cloned().map(Some).collect();
                (0..=m).for_each(|i| s[i.min(k + m - 1)] = None);
                if k > m {
                    assert!(!decode(&mut s, k));
                }
            }
        }
    }

    #[test]
    fn repairs_follow_the_loss() {
        assert_eq!(repair(50, 0.0, 0.002), 0);
        assert!(repair(50, 0.03, 0.002) > repair(50, 0.005, 0.002));
        assert!(repair(50, 0.03, 0.002) < 12);
    }
}
