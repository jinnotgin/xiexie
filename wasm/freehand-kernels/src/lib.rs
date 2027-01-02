mod cnn;
mod geom;
mod raster;

use std::alloc::{alloc, Layout};

// Shared scratch layout for CNN + rasterizer + stroke I/O:
//   BUF_A/B/C: each 92,160 B (23,040 f32)
//   INPUT:     64,512 B (7 * 48 * 48 f32)
//   QIN:       46,080 B (144 * 160 i16 or u7)
//   QSCALE:       576 B (144 f32)
//   QMIN:         576 B (144 f32)
//   IO_XY:     32,768 B (4,096 (x,y) f32 pairs = 8,192 f32)
//   IO_OFF:     1,024 B (256 i32 stroke offsets)
//   OUT_F64:       64 B (8 f64 return slots)
// Total = 422,080 B (16-byte aligned).
pub const SCRATCH_BYTES: usize = 422_080;

#[repr(C, align(16))]
struct AlignedScratch([u8; SCRATCH_BYTES]);

static mut SCRATCH: AlignedScratch = AlignedScratch([0; SCRATCH_BYTES]);

#[cfg(feature = "embedded")]
#[repr(C, align(16))]
struct AlignedWeights<const N: usize>([u8; N]);

#[cfg(feature = "embedded")]
const PACKED_WEIGHTS_LEN: usize = include_bytes!("../packed-weights.bin").len();

#[cfg(feature = "embedded")]
static WEIGHTS: AlignedWeights<PACKED_WEIGHTS_LEN> =
    AlignedWeights(*include_bytes!("../packed-weights.bin"));

#[no_mangle]
pub extern "C" fn scratch_base() -> usize {
    core::ptr::addr_of_mut!(SCRATCH) as usize
}

#[cfg(feature = "embedded")]
#[no_mangle]
pub extern "C" fn weights_base() -> usize {
    core::ptr::addr_of!(WEIGHTS) as usize
}

#[no_mangle]
pub extern "C" fn alloc_aligned(bytes: usize) -> usize {
    if bytes == 0 {
        return 0;
    }
    let layout = Layout::from_size_align(bytes, 16).unwrap();
    unsafe { alloc(layout) as usize }
}
