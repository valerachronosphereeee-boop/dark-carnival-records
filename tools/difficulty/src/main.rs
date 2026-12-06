// Читает сложность (m_nCustomGameDifficulty) из начала записи Dota 2: .dem или начало архива Zstandard.
use source2_demo::prelude::*;
use std::io::Read;

static mut FOUND: i32 = -1;

#[derive(Default)]
struct Probe;
impl Observer for Probe {
    fn interests(&self) -> Interests { Interests::ENTITY_STATE | Interests::ENTITY_EVENTS }
    fn on_entity(&mut self, _ctx: &Context, _e: EntityEvents, entity: &Entity) -> ObserverResult {
        if entity.class().name() == "CDOTAGamerulesProxy" {
            if let Ok(v) = entity.get_property_by_name("m_pGameRules.m_nCustomGameDifficulty") {
                let s = format!("{:?}", v);
                let n: String = s.split(|c| c == '(' || c == ')').nth(1).unwrap_or("").to_string();
                if let Ok(x) = n.parse::<i32>() { unsafe { FOUND = x; } return Err(anyhow::anyhow!("done")); }
            }
        }
        Ok(())
    }
}

fn varint(b: &[u8], i: &mut usize) -> Option<u64> {
    let (mut r, mut s) = (0u64, 0);
    loop { let x = *b.get(*i)?; *i += 1; r |= ((x & 0x7f) as u64) << s; s += 7; if x & 0x80 == 0 { return Some(r); } }
}
fn put_varint(v: &mut Vec<u8>, mut x: u64) { loop { let b = (x & 0x7f) as u8; x >>= 7; if x == 0 { v.push(b); break; } v.push(b | 0x80); } }

fn main() {
    let mut b = Vec::new();
    std::io::stdin().read_to_end(&mut b).unwrap();
    // записи на серверах Valve сжаты Zstandard (хотя называются .dem.bz2); начало архива распаковываем до обрыва
    if b.len() > 4 && b[..4] == [0x28, 0xb5, 0x2f, 0xfd] {
        let mut out = Vec::new();
        if let Ok(mut dec) = zstd::stream::read::Decoder::new(&b[..]) {
            let mut chunk = vec![0u8; 1 << 16];
            loop {
                match dec.read(&mut chunk) { Ok(0) | Err(_) => break, Ok(n) => out.extend_from_slice(&chunk[..n]) }
            }
        }
        b = out;
    }
    if b.len() < 16 || &b[..8] != b"PBDEMS2\0" { println!("-1"); return; }
    // обрезаем по последнему целому кадру и дописываем Stop + FileInfo, чтобы парсер принял неполный файл
    let mut i = 16; let mut end = 16;
    loop {
        let st = i;
        let ok = (|| { varint(&b, &mut i)?; varint(&b, &mut i)?; let sz = varint(&b, &mut i)? as usize; if i + sz > b.len() { return None; } i += sz; Some(()) })();
        if ok.is_none() { let _ = st; break; }
        end = i;
    }
    b.truncate(end);
    put_varint(&mut b, 0); put_varint(&mut b, 0); put_varint(&mut b, 0); // DEM_Stop
    let off = b.len() as u32;
    let info = [0x10u8, 0xa0, 0x8d, 0x06]; // playback_ticks = 100000
    put_varint(&mut b, 2); put_varint(&mut b, 0); put_varint(&mut b, info.len() as u64); b.extend_from_slice(&info);
    b[8..12].copy_from_slice(&off.to_le_bytes());
    let res = (|| -> Result<(), Box<dyn std::error::Error>> {
        let mut p = Parser::new(&b)?; p.register_observer::<Probe>(); p.run_to_end()?; Ok(())
    })();
    let f = unsafe { FOUND };
    if f < 0 { if let Err(e) = res { eprintln!("{}", e); } }
    println!("{}", f);
}
