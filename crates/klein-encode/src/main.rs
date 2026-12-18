//! klein-encode: Klein Studio's video encoder (docs/adr/0004). The daemon spawns it with an argument array and
//! writes raw RGBA frames, rows top first, to its stdin; it writes one MP4. NVENC when the GPU has it, software
//! otherwise. Progress goes to stdout as JSON lines; the reason for a failure goes to stderr.
//!
//! Exit codes: 0 done; 2 bad arguments; 3 the input ended before the last frame; 4 encoder or I/O error.
//! On 3 and 4 the output file is removed: a partial video is never left behind.

mod encode;

use std::process::ExitCode;

/// Caps, the same as the daemon's (packages/host/src/video.ts): checked again here because this binary can be
/// run by anyone.
pub const MAX_SIDE: u32 = 4096;
pub const MAX_AREA: u32 = 3840 * 2160;
pub const MAX_FPS: u32 = 120;
pub const MAX_SECONDS: u32 = 120;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Codec {
    H264,
    Hevc,
    Av1,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// The GPU's encoder if it opens, else software.
    Auto,
    Gpu,
    Cpu,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Args {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub frames: u32,
    pub out: String,
    pub codec: Codec,
    pub mode: Mode,
    /// Constant quality: lower is better; 18 keeps flat design colours above 40 dB.
    pub quality: u32,
}

/// The encoders to try, in order, by FFmpeg name.
pub fn encoders(codec: Codec, mode: Mode) -> Vec<&'static str> {
    let (gpu, cpu) = match codec {
        Codec::H264 => ("h264_nvenc", "libx264"),
        Codec::Hevc => ("hevc_nvenc", "libx265"),
        Codec::Av1 => ("av1_nvenc", "libsvtav1"),
    };
    match mode {
        Mode::Auto => vec![gpu, cpu],
        Mode::Gpu => vec![gpu],
        Mode::Cpu => vec![cpu],
    }
}

fn number(name: &str, value: Option<&String>) -> Result<u32, String> {
    value
        .and_then(|v| v.parse::<u32>().ok())
        .ok_or_else(|| format!("{name} needs a whole number"))
}

pub fn parse(argv: &[String]) -> Result<Args, String> {
    let (mut width, mut height, mut fps, mut frames) = (None, None, None, None);
    let (mut out, mut codec, mut mode, mut quality) = (None, Codec::H264, Mode::Auto, 18);
    let mut it = argv.iter();
    while let Some(flag) = it.next() {
        let value = it.next();
        match flag.as_str() {
            "--width" => width = Some(number(flag, value)?),
            "--height" => height = Some(number(flag, value)?),
            "--fps" => fps = Some(number(flag, value)?),
            "--frames" => frames = Some(number(flag, value)?),
            "--quality" => quality = number(flag, value)?,
            "--out" => out = Some(value.ok_or("--out needs a path")?.clone()),
            "--codec" => {
                codec = match value.map(String::as_str) {
                    Some("h264") => Codec::H264,
                    Some("hevc") => Codec::Hevc,
                    Some("av1") => Codec::Av1,
                    _ => return Err("--codec is h264, hevc or av1".into()),
                }
            }
            "--encoder" => {
                mode = match value.map(String::as_str) {
                    Some("auto") => Mode::Auto,
                    Some("gpu") => Mode::Gpu,
                    Some("cpu") => Mode::Cpu,
                    _ => return Err("--encoder is auto, gpu or cpu".into()),
                }
            }
            _ => return Err(format!("unknown argument {flag}")),
        }
    }
    let width = width.ok_or("--width is required")?;
    let height = height.ok_or("--height is required")?;
    let fps = fps.ok_or("--fps is required")?;
    let frames = frames.ok_or("--frames is required")?;
    let out = out.ok_or("--out is required")?;
    if width == 0 || height == 0 || width % 2 == 1 || height % 2 == 1 {
        return Err("width and height must be even and more than 0".into());
    }
    if width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_AREA {
        return Err(format!("a frame is at most {MAX_SIDE} on a side and 3840 x 2160 in area"));
    }
    if fps == 0 || fps > MAX_FPS {
        return Err(format!("fps is 1 to {MAX_FPS}"));
    }
    if frames == 0 || frames > fps * MAX_SECONDS {
        return Err(format!("frames is 1 to {MAX_SECONDS} seconds' worth"));
    }
    if !(1..=51).contains(&quality) {
        return Err("--quality is 1 to 51".into());
    }
    Ok(Args { width, height, fps, frames, out, codec, mode, quality })
}

fn main() -> ExitCode {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    if argv.first().map(String::as_str) == Some("--probe") {
        let usable = encode::probe();
        let list: Vec<String> = usable.iter().map(|n| format!("\"{n}\"")).collect();
        println!("{{\"encoders\":[{}]}}", list.join(","));
        return ExitCode::SUCCESS;
    }
    let args = match parse(&argv) {
        Ok(a) => a,
        Err(e) => {
            eprintln!("klein-encode: {e}");
            return ExitCode::from(2);
        }
    };
    match encode::run(&args, &mut std::io::stdin().lock(), &mut std::io::stdout().lock()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            let _ = std::fs::remove_file(&args.out);
            eprintln!("klein-encode: {}", e.message);
            ExitCode::from(if e.early_end { 3 } else { 4 })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(extra: &str) -> Vec<String> {
        format!("--width 64 --height 64 --fps 30 --frames 30 --out x.mp4 {extra}")
            .split_whitespace()
            .map(String::from)
            .collect()
    }

    #[test]
    fn reads_a_full_command() {
        let a = parse(&args("--codec hevc --encoder cpu --quality 20")).unwrap();
        assert_eq!((a.width, a.height, a.fps, a.frames), (64, 64, 30, 30));
        assert_eq!((a.codec, a.mode, a.quality, a.out.as_str()), (Codec::Hevc, Mode::Cpu, 20, "x.mp4"));
    }

    #[test]
    fn defaults_to_h264_auto_18() {
        let a = parse(&args("")).unwrap();
        assert_eq!((a.codec, a.mode, a.quality), (Codec::H264, Mode::Auto, 18));
    }

    #[test]
    fn refuses_what_is_out_of_bounds() {
        for bad in [
            "--width 63",
            "--width 0",
            "--width 4098",
            "--height 4098",
            "--width 4096 --height 4096",
            "--fps 0",
            "--fps 121",
            "--frames 0",
            "--frames 3601",
            "--quality 0",
            "--codec vp9",
            "--encoder fast",
            "--bogus 1",
            "--width",
        ] {
            assert!(parse(&args(bad)).is_err(), "{bad} should be refused");
        }
        assert!(parse(&args("--width 3840 --height 2160 --fps 60 --frames 7200")).is_ok());
        assert!(parse(&args("--width 2160 --height 3840")).is_ok());
        let no_out: Vec<String> = "--width 64 --height 64 --fps 30 --frames 1".split(' ').map(String::from).collect();
        assert!(parse(&no_out).unwrap_err().contains("--out"));
    }

    #[test]
    fn tries_the_gpu_first_then_software() {
        assert_eq!(encoders(Codec::H264, Mode::Auto), ["h264_nvenc", "libx264"]);
        assert_eq!(encoders(Codec::Hevc, Mode::Auto), ["hevc_nvenc", "libx265"]);
        assert_eq!(encoders(Codec::Av1, Mode::Auto), ["av1_nvenc", "libsvtav1"]);
        assert_eq!(encoders(Codec::H264, Mode::Cpu), ["libx264"]);
        assert_eq!(encoders(Codec::H264, Mode::Gpu), ["h264_nvenc"]);
    }
}
