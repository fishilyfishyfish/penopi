//! Rollout targets for supervised training (experiment).
//! label: rollout_train label n=<positions> trials=<per position> seed=<s> out=<file> [init=<weights>]
//!   collects pre-roll contact positions from 1-ply self-play (10% second-best moves) and labels each with
//!   a full cubeless rollout played by the net at 1-ply; writes encoded inputs + 5 target probabilities.
//! train: rollout_train train data=<f1,f2,..> out=<file> [init=<weights>] epochs=2 lr=0.002 lr_end=0.0005 eval_pairs=2000
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Write};
use std::time::Instant;

use palamedes::board::{Board, Side};
use palamedes::eval::is_race;
use palamedes::nn::{Net, NnEval, OUTPUTS, Sparse, from_probs};
use palamedes::play::{OnePly, Player, parallel_mirror_match};
use palamedes::rng::Rng;
use palamedes::rollout::rollout;
use palamedes::search::rank_moves;

fn load(p: &Option<String>) -> NnEval {
    match p {
        Some(p) => NnEval::new(Net::read_from(&mut BufReader::new(File::open(p).expect("init"))).expect("read init")),
        None => NnEval::embedded(),
    }
}

fn collect(e: &NnEval, n: usize, seed: u64) -> Vec<(Board, Side)> {
    let mut out = Vec::with_capacity(n);
    let mut g = 0u64;
    while out.len() < n {
        let mut rng = Rng::new(seed.wrapping_mul(1_000_003).wrapping_add(g));
        g += 1;
        let mut b = Board::start();
        let mut side = if g % 2 == 0 { Side::White } else { Side::Black };
        let mut first = true;
        let mut k = 0;
        while b.result().is_none() && out.len() < n {
            let (d1, d2) = loop {
                let r = rng.roll();
                if !first || r.0 != r.1 { break r; }
            };
            // take every 3rd contact position so one game does not dominate
            if !first && !is_race(&b) && k % 3 == 0 { out.push((b, side)); }
            k += 1;
            first = false;
            let ranked = rank_moves(e, &b, side, d1, d2);
            let pick = if ranked.len() > 1 && rng.below(10) == 0 { 1 } else { 0 };
            b = ranked[pick].board;
            side = side.opp();
        }
    }
    out
}

// record: flat board length (u8), flat board, side to roll (u8), 5 target probabilities (f32)
fn write_rec(f: &mut impl Write, b: &Board, s: Side, t: &[f32; OUTPUTS]) {
    let fl = b.to_flat();
    f.write_all(&[fl.len() as u8]).unwrap();
    f.write_all(&fl).unwrap();
    f.write_all(&[s.idx() as u8]).unwrap();
    for v in t { f.write_all(&v.to_le_bytes()).unwrap(); }
}

fn read_all(path: &str, e: &NnEval) -> Vec<(Sparse, [f32; OUTPUTS])> {
    let mut buf = Vec::new();
    BufReader::new(File::open(path).expect("data")).read_to_end(&mut buf).unwrap();
    let mut out = Vec::new();
    let mut p = 0;
    let f32_at = |p: usize| f32::from_le_bytes([buf[p], buf[p + 1], buf[p + 2], buf[p + 3]]);
    while p < buf.len() {
        let n = buf[p] as usize; p += 1;
        let b = Board::from_flat(&buf[p..p + n]).expect("board"); p += n;
        let s = Side::from_index(buf[p] as usize).expect("side"); p += 1;
        let x = e.net.encode(&b, s);
        let mut t = [0f32; OUTPUTS];
        for o in t.iter_mut() { *o = f32_at(p); p += 4; }
        out.push((x, t));
    }
    out
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mode = args[0].clone();
    let mut kv = std::collections::HashMap::new();
    for a in &args[1..] { let (k, v) = a.split_once('=').expect("key=value"); kv.insert(k.to_string(), v.to_string()); }
    let get = |k: &str, d: &str| kv.get(k).cloned().unwrap_or(d.to_string());
    let init = kv.get("init").cloned();
    let threads: usize = get("threads", "4").parse().unwrap();
    let t0 = Instant::now();
    if mode == "label" {
        let n: usize = get("n", "1000").parse().unwrap();
        let trials: u32 = get("trials", "324").parse().unwrap();
        let seed: u64 = get("seed", "1").parse().unwrap();
        let out = get("out", "/tmp/ro.bin");
        let e = load(&init);
        let per = n / threads;
        let recs: Vec<(Board, Side, [f32; OUTPUTS])> = std::thread::scope(|sc| {
            let hs: Vec<_> = (0..threads as u64).map(|t| {
                let e = e.clone();
                sc.spawn(move || {
                    collect(&e, per, seed * 1000 + t).into_iter().enumerate().map(|(i, (b, s))| {
                        // the side to roll is `s`; rollout() takes the position after the other side moved
                        let r = rollout(&e, &b, s.opp(), 0, trials, seed ^ ((t << 40) + i as u64));
                        let p = r.probs().invert().clamped();
                        (b, s, from_probs(&p))
                    }).collect::<Vec<_>>()
                })
            }).collect();
            hs.into_iter().flat_map(|h| h.join().unwrap()).collect()
        });
        let mut f = BufWriter::new(File::create(&out).expect("out"));
        for (b, s, t) in &recs { write_rec(&mut f, b, *s, t); }
        f.flush().unwrap();
        println!("labelled {} positions x {trials} trials in {:.0}s -> {out}", recs.len(), t0.elapsed().as_secs_f64());
    } else {
        let files = get("data", "");
        let start = load(&init);
        let mut data = Vec::new();
        for f in files.split(',').filter(|s| !s.is_empty()) { data.extend(read_all(f, &start)); }
        let epochs: usize = get("epochs", "2").parse().unwrap();
        let lr0: f32 = get("lr", "0.002").parse().unwrap();
        let lr1: f32 = get("lr_end", "0.0005").parse().unwrap();
        let pairs: u32 = get("eval_pairs", "2000").parse().unwrap();
        let out = get("out", "/tmp/ro-net.bin");
        let mut net = (*start.net).clone();
        let mut order: Vec<usize> = (0..data.len()).collect();
        let mut rng = Rng::new(99);
        let mut h = Vec::with_capacity(net.hidden);
        let total = (epochs * data.len()) as f32;
        let (mut step, mut loss) = (0f32, 0f64);
        for _ in 0..epochs {
            for i in (1..order.len()).rev() { order.swap(i, rng.below(i as u64 + 1) as usize); }
            for &i in &order {
                let lr = lr0 + (lr1 - lr0) * step / total;
                loss += net.train_step(&data[i].0, &data[i].1, lr, &mut h) as f64;
                step += 1.0;
            }
        }
        let cur = NnEval::new(net);
        let mut f = BufWriter::new(File::create(&out).expect("out"));
        cur.net.write_to(&mut f).expect("write");
        f.flush().unwrap();
        let (a, b) = (cur.clone(), start.clone());
        let st = parallel_mirror_match(
            |_| Box::new(OnePly::new(a.clone(), "new")) as Box<dyn Player>,
            |_| Box::new(OnePly::new(b.clone(), "start")) as Box<dyn Player>,
            pairs, 424_242, threads);
        println!("trained on {} records, loss {:.4}; vs start 1-ply: ppg {:+.3} ± {:.3}, wins {:.1}%, {:.0}s",
            data.len(), loss / step as f64, st.ppg(), st.ppg_stderr(), 100.0 * st.win_rate(), t0.elapsed().as_secs_f64());
    }
}
