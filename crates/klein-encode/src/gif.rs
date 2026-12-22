//! A GIF: one palette for the whole scene (FFmpeg's palettegen over every frame, then paletteuse), so a colour keeps
//! its index from frame to frame and nothing flickers. Transparency below half is clear, as GIF has no partial alpha.
use crate::Args;
use crate::encode::{Failure, failure, read_frame, say};
use ffmpeg_next::{self as ff, Rational, codec, filter, format};
use std::io::{Read, Write};

fn graph(a: &Args) -> Result<filter::Graph, ff::Error> {
    let mut g = filter::Graph::new();
    let source = format!("video_size={}x{}:pix_fmt=rgba:time_base=1/{}:pixel_aspect=1/1", a.width, a.height, a.fps);
    g.add(&filter::find("buffer").ok_or(ff::Error::FilterNotFound)?, "in", &source)?;
    g.add(&filter::find("buffersink").ok_or(ff::Error::FilterNotFound)?, "out", "")?;
    g.output("in", 0)?.input("out", 0)?.parse(
        "split[a][b];[a]palettegen=stats_mode=full:reserve_transparent=1[p];\
         [b][p]paletteuse=dither=sierra2_4a:alpha_threshold=128",
    )?;
    g.validate()?;
    Ok(g)
}

pub fn run(a: &Args, input: &mut impl Read, progress: &mut impl Write) -> Result<(), Failure> {
    ff::log::set_level(ff::log::Level::Error);
    let mut g = graph(a)?;
    let found = ff::encoder::find(codec::Id::GIF).ok_or_else(|| failure("FFmpeg has no GIF encoder"))?;
    let mut octx = format::output_as(&a.out, "gif")?;
    let time_base = Rational::new(1, a.fps as i32);
    let mut enc = codec::context::Context::new_with_codec(found).encoder().video()?;
    enc.set_width(a.width);
    enc.set_height(a.height);
    enc.set_format(format::Pixel::PAL8);
    enc.set_time_base(time_base);
    let mut enc = enc.open_as(found)?;
    {
        let mut ost = octx.add_stream(found)?;
        ost.set_parameters(&enc);
        ost.set_time_base(time_base);
    }
    say(progress, "{\"encoder\":\"gif\"}".into());
    octx.write_header()?;
    let stream_tb = octx.stream(0).ok_or_else(|| failure("the stream is missing"))?.time_base();

    let mut packet = ff::Packet::empty();
    let mut paletted = ff::frame::Video::empty();
    let mut drain = |g: &mut filter::Graph, enc: &mut ff::encoder::Video, octx: &mut format::context::Output| {
        while g.get("out").expect("the sink").sink().frame(&mut paletted).is_ok() {
            enc.send_frame(&paletted)?;
            while enc.receive_packet(&mut packet).is_ok() {
                packet.set_stream(0);
                // the muxer times a frame by the next one's start, so the last has only this to go by
                packet.set_duration(1);
                packet.rescale_ts(time_base, stream_tb);
                packet.write_interleaved(octx)?;
            }
        }
        Ok::<(), ff::Error>(())
    };
    let mut rgba = ff::frame::Video::new(format::Pixel::RGBA, a.width, a.height);
    for i in 0..a.frames {
        read_frame(input, &mut rgba, i, a.frames)?;
        rgba.set_pts(Some(i as i64));
        g.get("in").expect("the source").source().add(&rgba)?;
        // nothing comes out until the palette is made at the end; the frames wait in the graph
        drain(&mut g, &mut enc, &mut octx)?;
        say(progress, format!("{{\"frame\":{}}}", i + 1));
    }
    g.get("in").expect("the source").source().flush()?;
    drain(&mut g, &mut enc, &mut octx)?;
    enc.send_eof()?;
    while enc.receive_packet(&mut packet).is_ok() {
        packet.set_stream(0);
        packet.set_duration(1);
        packet.rescale_ts(time_base, stream_tb);
        packet.write_interleaved(&mut octx)?;
    }
    octx.write_trailer()?;
    say(progress, format!("{{\"done\":{}}}", a.frames));
    Ok(())
}
