//! The binary end to end: frames in, a file FFmpeg reads back; a short input leaves nothing.
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const BIN: &str = env!("CARGO_BIN_EXE_klein-encode");

fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("klein-encode-test-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir.join(name)
}

/// Runs the encoder on `frames` frames of 64 x 64, writing `send` of them; returns the exit code and stdout.
fn encode(out: &Path, frames: u32, send: u32, extra: &[&str]) -> (i32, String) {
    let mut child = Command::new(BIN)
        .args(["--width", "64", "--height", "64", "--fps", "30", "--frames", &frames.to_string()])
        .args(["--out", out.to_str().unwrap()])
        .args(extra)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    for i in 0..send {
        let frame: Vec<u8> = (0..64 * 64).flat_map(|p| [(i * 20) as u8, (p % 64 * 4) as u8, 128, 255]).collect();
        let _ = stdin.write_all(&frame); // a refused command has stopped reading
    }
    drop(stdin);
    let output = child.wait_with_output().unwrap();
    (output.status.code().unwrap_or(-1), String::from_utf8(output.stdout).unwrap())
}

fn probe(path: &Path, entries: &str) -> String {
    let o = Command::new("ffprobe")
        .args(["-v", "error", "-count_frames", "-select_streams", "v:0", "-of", "csv=p=0"])
        .args(["-show_entries", entries, path.to_str().unwrap()])
        .output()
        .expect("ffprobe is installed");
    String::from_utf8(o.stdout).unwrap().trim().to_string()
}

#[test]
fn twelve_frames_in_software_are_twelve_frames_of_h264_bt709() {
    let out = temp("twelve.mp4");
    let (code, stdout) = encode(&out, 12, 12, &["--encoder", "cpu"]);
    assert_eq!(code, 0, "{stdout}");
    assert!(stdout.starts_with("{\"encoder\":\"libx264\"}"), "{stdout}");
    assert!(stdout.trim_end().ends_with("{\"done\":12}"), "{stdout}");
    assert_eq!(probe(&out, "stream=codec_name,nb_read_frames,r_frame_rate,color_space"), "h264,bt709,30/1,12");
    std::fs::remove_file(&out).unwrap();
}

#[test]
fn an_input_that_ends_early_exits_3_and_leaves_no_file() {
    let out = temp("short.mp4");
    let (code, _) = encode(&out, 12, 5, &["--encoder", "cpu"]);
    assert_eq!(code, 3);
    assert!(!out.exists());
}

#[test]
fn bad_arguments_exit_2_and_write_nothing() {
    let out = temp("bad.mp4");
    let (code, _) = encode(&out, 0, 0, &[]);
    assert_eq!(code, 2);
    assert!(!out.exists());
}

#[test]
fn probe_lists_software_h264() {
    let o = Command::new(BIN).arg("--probe").output().unwrap();
    assert!(String::from_utf8(o.stdout).unwrap().contains("\"libx264\""));
}

#[test]
fn every_gif_frame_lasts_one_frame_the_last_too() {
    let out = temp("delays.gif");
    let (code, stdout) = encode(&out, 12, 12, &["--format", "gif"]);
    assert_eq!(code, 0, "{stdout}");
    // each Graphic Control Extension (21 F9 04 flags delay-lo delay-hi index 00) holds a frame's delay in 1/100 s
    let b = std::fs::read(&out).unwrap();
    let delays: Vec<u16> = b
        .windows(8)
        .filter(|w| w[..3] == [0x21, 0xf9, 4] && w[7] == 0)
        .map(|w| u16::from_le_bytes([w[4], w[5]]))
        .collect();
    assert_eq!(delays.len(), 12, "{delays:?}");
    // 12 frames at 30 fps: 40 in all, and a browser plays a delay under 2 as 10
    assert_eq!(delays.iter().sum::<u16>(), 40, "{delays:?}");
    assert!(delays.iter().all(|d| (3..=4).contains(d)), "{delays:?}");
    std::fs::remove_file(&out).unwrap();
}
