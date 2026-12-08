// Читает полную запись матча Балагана (stdin: .dem или архив Zstandard) и печатает JSON:
// для каждого игрока — герой, SteamID, примочки (affix) с уровнем 1–5 и реликвии.
// Примочки и реликвии видны по модификаторам на герое: «от» какого предмета модификатор — тот предмет и есть примочка/реликвия.
use source2_demo::prelude::*;
use source2_demo::proto::CDotaModifierBuffTableEntry;
use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;

#[derive(Default)]
struct P { hero: String, steam: u64, af: BTreeMap<String, i64>, rl: BTreeSet<String> }

#[derive(Default)]
struct Reader { players: BTreeMap<i64, P> }

fn num(e: &Entity, f: &str) -> Option<i64> {
    let s = format!("{:?}", e.get_property_by_name(f).ok()?);
    s.split(|c| c == '(' || c == ')').nth(1)?.parse::<f64>().ok().map(|x| x as i64)
}
fn unum(e: &Entity, f: &str) -> Option<u64> {
    let s = format!("{:?}", e.get_property_by_name(f).ok()?);
    s.split(|c| c == '(' || c == ')').nth(1)?.parse::<u64>().ok()
}
fn ename(ctx: &Context, e: &Entity) -> String {
    let n = num(e, "m_pEntity.m_nameStringTableIndex").unwrap_or(-1);
    if n >= 0 {
        if let Ok(t) = ctx.string_tables().get_by_name("EntityNames") {
            if let Ok(r) = t.get_row_by_index(n as usize) { return r.key().to_string(); }
        }
    }
    String::new()
}

impl Observer for Reader {
    fn interests(&self) -> Interests { Interests::ENTITY_STATE | Interests::REPLAY_END | Interests::STRING_TABLE_STATE | Interests::STRING_TABLE_ENTRIES }
    fn on_string_table(&mut self, ctx: &Context, st: &StringTable, modified: &[i32]) -> ObserverResult {
        if st.name() != "ActiveModifiers" { return Ok(()); }
        for &i in modified {
            let Ok(row) = st.get_row_by_index(i as usize) else { continue };
            let Some(v) = row.value() else { continue };
            let Ok(m) = CDotaModifierBuffTableEntry::decode(v) else { continue };
            let Ok(hero) = ctx.entities().get_by_handle(m.parent.unwrap_or(16777215) as usize) else { continue };
            if !hero.class().name().starts_with("CDOTA_Unit_Hero_") { continue; }
            let Ok(src) = ctx.entities().get_by_handle(m.ability.unwrap_or(16777215) as usize) else { continue };
            let n = ename(ctx, src);
            let pid = num(hero, "m_iPlayerID").unwrap_or(-1);
            if pid < 0 { continue; }
            let p = self.players.entry(pid).or_default();
            if p.hero.is_empty() { p.hero = ename(ctx, hero); }
            if let Some(a) = n.strip_prefix("item_dark_carnival_affix_") {
                let lv = m.ability_level.unwrap_or(1).max(1) as i64;
                let e = p.af.entry(a.to_string()).or_insert(0);
                if lv > *e { *e = lv; }
            } else if n.starts_with("item_dark_carnival_relic_") {
                p.rl.insert(n.trim_start_matches("item_").to_string());
            }
        }
        Ok(())
    }
    fn on_stop(&mut self, ctx: &Context) -> ObserverResult {
        for e in ctx.entities().iter() {
            let c = e.class().name();
            if c.starts_with("CDOTA_Unit_Hero_") {
                if let Some(pid) = num(e, "m_iPlayerID") { let p = self.players.entry(pid).or_default(); if p.hero.is_empty() { p.hero = ename(ctx, e); } }
            } else if c == "CDOTAPlayerController" {
                let pid = num(e, "m_nPlayerID").or_else(|| num(e, "m_iPlayerID"));
                let st = unum(e, "m_steamID").unwrap_or(0);
                if let Some(pid) = pid { if st > 0 { self.players.entry(pid).or_default().steam = st; } }
            }
        }
        Ok(())
    }
}

fn esc(s: &str) -> String { s.replace('\\', "\\\\").replace('"', "\\\"") }

fn main() {
    let mut b = Vec::new();
    std::io::stdin().read_to_end(&mut b).unwrap();
    if b.len() > 4 && b[..4] == [0x28, 0xb5, 0x2f, 0xfd] {
        let mut out = Vec::new();
        if let Ok(mut d) = zstd::stream::read::Decoder::new(&b[..]) { let _ = d.read_to_end(&mut out); }
        b = out;
    }
    let mut p = match Parser::new(&b) { Ok(p) => p, Err(e) => { println!("{{\"error\":\"{}\"}}", esc(&e.to_string())); return; } };
    let h = p.register_observer::<Reader>();
    let res = p.run_to_end();
    let r = h.borrow();
    let mut parts = Vec::new();
    for (pid, pl) in &r.players {
        if pl.hero.is_empty() { continue; }
        let af: Vec<String> = pl.af.iter().map(|(k, v)| format!("[\"{}\",{}]", esc(k), v)).collect();
        let rl: Vec<String> = pl.rl.iter().map(|k| format!("\"{}\"", esc(k))).collect();
        parts.push(format!("{{\"pid\":{},\"hero\":\"{}\",\"steam\":\"{}\",\"af\":[{}],\"rl\":[{}]}}", pid, esc(&pl.hero), pl.steam, af.join(","), rl.join(",")));
    }
    let err = res.err().map(|e| format!(",\"warn\":\"{}\"", esc(&e.to_string()))).unwrap_or_default();
    println!("{{\"players\":[{}]{}}}", parts.join(","), err);
}
