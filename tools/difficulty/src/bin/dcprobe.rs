// Разведка: что лежит в полной записи матча Балагана — сувениры, «примочки» (affix) на предметах, реликвии.
// Читает .dem (или архив Zstandard) из stdin и печатает инвентарь героев с примочками и сувенирами.
use source2_demo::prelude::*;
use std::collections::{BTreeMap, BTreeSet};
use source2_demo::proto::CDotaModifierBuffTableEntry;
use std::io::Read;

#[derive(Default)]
struct Probe { mid: bool, mods: BTreeMap<String, usize> }

fn num(e: &Entity, f: &str) -> Option<i64> {
    let s = format!("{:?}", e.get_property_by_name(f).ok()?);
    s.split(|c| c == '(' || c == ')').nth(1)?.parse::<f64>().ok().map(|x| x as i64)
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
fn item_line(ctx: &Context, it: &Entity) -> String {
    let mut s = format!("{} [{}]", ename(ctx, it), it.class().name());
    for f in ["m_iLevel", "m_nEldritchAffixID", "m_nImbuedAbility", "m_iCurrentCharges", "m_iPlayerOwnerID"] {
        if let Some(v) = num(it, f) { s += &format!(" {}={}", f.trim_start_matches("m_"), v); }
    }
    s
}

fn dump(ctx: &Context, tag: &str) {
    println!("===== {} tick {} =====", tag, ctx.tick());
    // герои и их инвентарь
    for e in ctx.entities().iter() {
        let c = e.class().name();
        if !c.starts_with("CDOTA_Unit_Hero_") { continue; }
        println!("--- ГЕРОЙ {} игрок={:?}", c, num(e, "m_iPlayerID"));
        for f in e.fields() {
            if f.name.contains("m_hItems") || f.name.contains("Souvenir") || f.name.contains("Affix") || f.name.contains("Eldritch") {
                if let Some(v) = f.value {
                    let s = format!("{:?}", v);
                    let h: u32 = s.split(|c| c == '(' || c == ')').nth(1).and_then(|x| x.parse().ok()).unwrap_or(16777215);
                    if h == 16777215 { continue; }
                    let it = ctx.entities().get_by_handle(h as usize).map(|it| item_line(ctx, it)).unwrap_or_else(|_| format!("?{}", h));
                    println!("    {} -> {}", f.name, it);
                }
            }
        }
    }
    // все предметы с примочкой и все сущности примочек/сувениров
    println!("--- предметы с m_nEldritchAffixID>1 и примочки/сувениры:");
    for e in ctx.entities().iter() {
        let c = e.class().name();
        if !c.starts_with("CDOTA_Item") { continue; }
        let aff = num(e, "m_nEldritchAffixID").unwrap_or(0);
        if aff > 1 || c.contains("Affix") || c.contains("Souvenir") || c.contains("Relic") {
            let owner = format!("{:?}", e.get_property_by_name("m_hOwnerEntity").ok());
            println!("  #{} {} owner={}", e.index(), item_line(ctx, e), owner);
        }
    }
}

fn tables(ctx: &Context) {
    println!("--- таблицы строк:");
    for t in ctx.string_tables().iter() { println!("  {} ({} строк)", t.name(), t.iter().count()); }
    println!("--- EntityNames: affix / souvenir / socket:");
    if let Ok(t) = ctx.string_tables().get_by_name("EntityNames") {
        for r in t.iter() { let k = r.key().to_lowercase(); if k.contains("affix") || k.contains("souvenir") || k.contains("socket") || k.contains("eldritch") { println!("  {} {}", r.index(), r.key()); } }
    }
    println!("--- строки внутри значений таблиц (souvenir/affix/eldritch/tonic):");
    let mut seen = BTreeSet::new();
    for t in ctx.string_tables().iter() {
        for r in t.iter() {
            let mut cands = vec![r.key().to_string()];
            if let Some(v) = r.value() {
                let mut cur = String::new();
                for &b in v { if (0x20..0x7f).contains(&b) { cur.push(b as char); } else { if cur.len() >= 6 { cands.push(cur.clone()); } cur.clear(); } }
                if cur.len() >= 6 { cands.push(cur); }
            }
            for s in cands { let l = s.to_lowercase(); if ["souvenir", "affix", "eldritch", "tonic"].iter().any(|w| l.contains(w)) && seen.insert(format!("[{}] {}", t.name(), s)) {} }
        }
    }
    for s in seen.iter().take(300) { println!("  {}", s); }
}

/** Кто носит модификатор: класс + игрок; имя способности/предмета, давшего модификатор. */
fn who(ctx: &Context, h: u32) -> String {
    if h == 16777215 { return "-".into(); }
    match ctx.entities().get_by_handle(h as usize) {
        Ok(e) => { let n = ename(ctx, e); let p = num(e, "m_iPlayerID").or_else(|| num(e, "m_iPlayerOwnerID")); format!("{}{}{}", e.class().name().trim_start_matches("CDOTA_"), if n.is_empty() { String::new() } else { format!(":{}", n) }, p.map(|x| format!("(игрок {})", x)).unwrap_or_default()) }
        Err(_) => format!("?{}", h),
    }
}

impl Observer for Probe {
    fn interests(&self) -> Interests { Interests::ENTITY_STATE | Interests::TICK_END | Interests::REPLAY_END | Interests::STRING_TABLE_STATE | Interests::STRING_TABLE_ENTRIES }
    fn on_string_table(&mut self, ctx: &Context, st: &StringTable, modified: &[i32]) -> ObserverResult {
        if st.name() != "ActiveModifiers" { return Ok(()); }
        let names = match ctx.string_tables().get_by_name("ModifierNames") { Ok(t) => t, Err(_) => return Ok(()) };
        for &i in modified {
            let row = match st.get_row_by_index(i as usize) { Ok(r) => r, Err(_) => continue };
            let v = match row.value() { Some(v) => v, None => continue };
            let m = match CDotaModifierBuffTableEntry::decode(v) { Ok(m) => m, Err(_) => continue };
            let cls = m.modifier_class.unwrap_or(-1);
            let name = names.get_row_by_index(cls.max(0) as usize).map(|r| r.key().to_string()).unwrap_or_default();
            let l = name.to_lowercase();
            if !(l.contains("souvenir") || l.contains("affix") || l.contains("relic") || l.contains("eldritch")) { continue; }
            let key = format!("{} | на {} | от {} | ур.{} стак {}", name, who(ctx, m.parent.unwrap_or(16777215)), who(ctx, m.ability.unwrap_or(16777215)), m.ability_level.unwrap_or(0), m.stack_count.unwrap_or(0));
            *self.mods.entry(key).or_default() += 1;
        }
        Ok(())
    }
    fn on_tick_end(&mut self, ctx: &Context) -> ObserverResult {
        if !self.mid && ctx.tick() > 30 * 60 * 20 { self.mid = true; dump(ctx, "20-я минута"); }
        Ok(())
    }
    fn on_stop(&mut self, ctx: &Context) -> ObserverResult {
        dump(ctx, "конец матча");
        println!("--- модификаторы сувениров/примочек/реликвий за матч ({}):", self.mods.len());
        for (k, n) in self.mods.iter().take(400) { println!("  {} x{}", k, n); }
        tables(ctx); Ok(())
    }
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
