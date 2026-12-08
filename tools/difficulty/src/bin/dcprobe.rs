// Разведка: что лежит в полной записи матча Балагана — сувениры, «примочки» на предметах, реликвии.
// Читает .dem из stdin и в конце матча печатает классы сущностей и поля по ключевым словам.
use source2_demo::prelude::*;
use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;

const KEYS: [&str; 18] = ["souvenir", "socket", "gem", "relic", "enhance", "upgrade", "rarity", "charm", "carnival",
    "custom", "imbue", "empower", "attach", "tier", "bonus", "quality", "level", "charges"];

fn hit(s: &str) -> bool { let l = s.to_lowercase(); KEYS.iter().any(|k| l.contains(k)) }

#[derive(Default)]
struct Probe { last_dump_tick: u32 }

fn item_name(ctx: &Context, e: &Entity) -> String {
    let idx = e.get_property_by_name("m_pEntity.m_nameStringableIndex").map(|v| format!("{:?}", v)).unwrap_or_default();
    let n: i32 = idx.split(|c| c == '(' || c == ')').nth(1).unwrap_or("-1").parse().unwrap_or(-1);
    if n >= 0 {
        if let Ok(t) = ctx.string_tables().get_by_name("EntityNames") {
            if let Ok(r) = t.get_row_by_index(n as usize) { return r.key().to_string(); }
        }
    }
    String::new()
}

fn dump(ctx: &Context, tag: &str) {
    println!("===== {} tick {} =====", tag, ctx.tick());
    let mut classes: BTreeMap<String, usize> = BTreeMap::new();
    for e in ctx.entities().iter() { *classes.entry(e.class().name().to_string()).or_default() += 1; }
    println!("--- классы ({}):", classes.len());
    for (c, n) in &classes { println!("  {} x{}", c, n); }
    // поля по ключевым словам у героев, предметов, игроков и всех «карнавальных» классов
    let mut item_fields: BTreeSet<String> = BTreeSet::new();
    let mut hero_fields: BTreeSet<String> = BTreeSet::new();
    let mut printed = 0usize;
    for e in ctx.entities().iter() {
        let c = e.class().name();
        let is_item = c.starts_with("CDOTA_Item");
        let is_hero = c.starts_with("CDOTA_Unit_Hero_");
        let special = hit(c) || c.contains("PlayerController") || c.contains("DataRadiant") || c.contains("PlayerPawn");
        if !(is_item || is_hero || special) { continue; }
        let mut lines = Vec::new();
        for f in e.fields() {
            if is_item { item_fields.insert(f.name.clone()); }
            if is_hero { hero_fields.insert(f.name.clone()); }
            if let Some(v) = f.value {
                if hit(&f.name) || (hit(c) && !c.starts_with("CDOTA_Unit_Hero_")) {
                    let s = format!("{:?}", v);
                    if s.contains("(0)") || s.contains("(false)") || s.contains("(0.0)") { continue; }
                    lines.push(format!("    {} [{}] = {}", f.name, f.field_type, &s[..s.len().min(160)]));
                }
            }
        }
        let name = if is_item { item_name(ctx, e) } else { String::new() };
        if !lines.is_empty() || (is_item && printed < 400) {
            println!("--- #{} {} {}", e.index(), c, name);
            for l in lines.iter().take(60) { println!("{}", l); }
            printed += 1;
        }
    }
    println!("--- все поля предметов ({}):", item_fields.len());
    for f in &item_fields { println!("  {}", f); }
    println!("--- поля героев по ключевым словам:");
    for f in hero_fields.iter().filter(|f| hit(f)) { println!("  {}", f); }
    println!("--- строки таблиц со словами souvenir/tonic/socket/gem/relic:");
    for t in ctx.string_tables().iter() {
        let mut n = 0;
        for r in t.iter() {
            let k = r.key().to_lowercase();
            if ["souvenir", "tonic", "socket", "gem", "relic", "sappers", "scope"].iter().any(|w| k.contains(w)) {
                if n < 80 { println!("  [{}] {}", t.name(), r.key()); }
                n += 1;
            }
        }
        if n > 80 { println!("  [{}] … ещё {}", t.name(), n - 80); }
    }
}

impl Observer for Probe {
    fn interests(&self) -> Interests { Interests::ENTITY_STATE | Interests::TICK_END | Interests::REPLAY_END }
    fn on_tick_end(&mut self, ctx: &Context) -> ObserverResult {
        // снимок в середине матча (часть предметов к концу может исчезнуть)
        if self.last_dump_tick == 0 && ctx.tick() > 30 * 60 * 12 { self.last_dump_tick = ctx.tick(); dump(ctx, "середина матча"); }
        Ok(())
    }
    fn on_stop(&mut self, ctx: &Context) -> ObserverResult { dump(ctx, "конец матча"); Ok(()) }
}

fn main() {
    let mut b = Vec::new();
    std::io::stdin().read_to_end(&mut b).unwrap();
    if b.len() > 4 && b[..4] == [0x28, 0xb5, 0x2f, 0xfd] {
        let mut out = Vec::new();
        zstd::stream::read::Decoder::new(&b[..]).unwrap().read_to_end(&mut out).ok();
        b = out;
    }
    let mut p = Parser::new(&b).expect("не запись Source 2");
    p.register_observer::<Probe>();
    if let Err(e) = p.run_to_end() { eprintln!("ошибка разбора: {}", e); }
}
