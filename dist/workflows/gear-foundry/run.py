"""Build a portable RPG armory from ten 5 × 2 equipment sheets."""
import argparse
import base64
import hashlib
import json
import tempfile
import zipfile
from itertools import groupby
from pathlib import Path

try:
    from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps
    from PIL.Image import Resampling
except ImportError:
    raise SystemExit("装备切图需要 Python 3 和 Pillow >= 9.1。")

# The release build inlines these resources for existing two-file updaters.
BUNDLED_CATALOG = "[\n  {\n    \"id\": \"blades\",\n    \"title\": \"近战武器\",\n    \"items\": [\n      {\n        \"id\": \"blades_01\",\n        \"name\": \"烬心长剑\",\n        \"description\": \"knightly longsword with ruby crossguard\"\n      },\n      {\n        \"id\": \"blades_02\",\n        \"name\": \"霜狼战斧\",\n        \"description\": \"frost-steel wolf battleaxe\"\n      },\n      {\n        \"id\": \"blades_03\",\n        \"name\": \"夜鸦匕首\",\n        \"description\": \"single curved raven dagger\"\n      },\n      {\n        \"id\": \"blades_04\",\n        \"name\": \"雷神重锤\",\n        \"description\": \"square lightning warhammer\"\n      },\n      {\n        \"id\": \"blades_05\",\n        \"name\": \"赤月弯刀\",\n        \"description\": \"crimson crescent scimitar\"\n      },\n      {\n        \"id\": \"blades_06\",\n        \"name\": \"圣堂钉锤\",\n        \"description\": \"gold sunburst flanged mace\"\n      },\n      {\n        \"id\": \"blades_07\",\n        \"name\": \"龙脊大剑\",\n        \"description\": \"serrated dragonbone greatsword\"\n      },\n      {\n        \"id\": \"blades_08\",\n        \"name\": \"深渊镰刀\",\n        \"description\": \"purple void scythe\"\n      },\n      {\n        \"id\": \"blades_09\",\n        \"name\": \"白银骑枪\",\n        \"description\": \"silver winged lance\"\n      },\n      {\n        \"id\": \"blades_10\",\n        \"name\": \"狱火巨刃\",\n        \"description\": \"chunky volcanic cleaver with lava cracks\"\n      }\n    ]\n  },\n  {\n    \"id\": \"ranged\",\n    \"title\": \"远程武器\",\n    \"items\": [\n      {\n        \"id\": \"ranged_01\",\n        \"name\": \"白鹿长弓\",\n        \"description\": \"ivory antler longbow\"\n      },\n      {\n        \"id\": \"ranged_02\",\n        \"name\": \"落日弩\",\n        \"description\": \"compact brass crossbow\"\n      },\n      {\n        \"id\": \"ranged_03\",\n        \"name\": \"暴风短弓\",\n        \"description\": \"silver lightning recurve bow\"\n      },\n      {\n        \"id\": \"ranged_04\",\n        \"name\": \"鬼火手炮\",\n        \"description\": \"black powder hand cannon\"\n      },\n      {\n        \"id\": \"ranged_05\",\n        \"name\": \"血羽箭筒\",\n        \"description\": \"quiver of red arrows\"\n      },\n      {\n        \"id\": \"ranged_06\",\n        \"name\": \"鹰眼飞刃\",\n        \"description\": \"winged throwing knife\"\n      },\n      {\n        \"id\": \"ranged_07\",\n        \"name\": \"猎龙重弩\",\n        \"description\": \"heavy bone arbalest\"\n      },\n      {\n        \"id\": \"ranged_08\",\n        \"name\": \"秘银投矛\",\n        \"description\": \"barbed throwing javelin\"\n      },\n      {\n        \"id\": \"ranged_09\",\n        \"name\": \"星轮飞盘\",\n        \"description\": \"spiked golden chakram\"\n      },\n      {\n        \"id\": \"ranged_10\",\n        \"name\": \"暮色火铳\",\n        \"description\": \"ornate flintlock pistol\"\n      }\n    ]\n  },\n  {\n    \"id\": \"helms\",\n    \"title\": \"头盔与冠冕\",\n    \"items\": [\n      {\n        \"id\": \"helms_01\",\n        \"name\": \"狮心王盔\",\n        \"description\": \"gold lion king helm\"\n      },\n      {\n        \"id\": \"helms_02\",\n        \"name\": \"霜卫面甲\",\n        \"description\": \"icy knight sallet\"\n      },\n      {\n        \"id\": \"helms_03\",\n        \"name\": \"乌鸦面具\",\n        \"description\": \"black raven beaked mask\"\n      },\n      {\n        \"id\": \"helms_04\",\n        \"name\": \"赤龙战盔\",\n        \"description\": \"red horned dragon helmet\"\n      },\n      {\n        \"id\": \"helms_05\",\n        \"name\": \"星辉头冠\",\n        \"description\": \"blue crystal circlet\"\n      },\n      {\n        \"id\": \"helms_06\",\n        \"name\": \"深渊兜帽\",\n        \"description\": \"violet faceless assassin hood\"\n      },\n      {\n        \"id\": \"helms_07\",\n        \"name\": \"蛮王角盔\",\n        \"description\": \"barbarian ram horn helm\"\n      },\n      {\n        \"id\": \"helms_08\",\n        \"name\": \"圣火王冠\",\n        \"description\": \"flame crown with rubies\"\n      },\n      {\n        \"id\": \"helms_09\",\n        \"name\": \"月影巫帽\",\n        \"description\": \"crescent wizard hat\"\n      },\n      {\n        \"id\": \"helms_10\",\n        \"name\": \"白翼头盔\",\n        \"description\": \"valkyrie winged helmet\"\n      }\n    ]\n  },\n  {\n    \"id\": \"armor\",\n    \"title\": \"胸甲与长袍\",\n    \"items\": [\n      {\n        \"id\": \"armor_01\",\n        \"name\": \"焰纹板甲\",\n        \"description\": \"crimson enameled breastplate\"\n      },\n      {\n        \"id\": \"armor_02\",\n        \"name\": \"凛冬战袍\",\n        \"description\": \"ice blue fur mantle cuirass\"\n      },\n      {\n        \"id\": \"armor_03\",\n        \"name\": \"刺客皮甲\",\n        \"description\": \"black leather rogue vest\"\n      },\n      {\n        \"id\": \"armor_04\",\n        \"name\": \"风暴鳞甲\",\n        \"description\": \"silver fishscale mail\"\n      },\n      {\n        \"id\": \"armor_05\",\n        \"name\": \"圣殿重铠\",\n        \"description\": \"gold paladin armor\"\n      },\n      {\n        \"id\": \"armor_06\",\n        \"name\": \"暮星法袍\",\n        \"description\": \"violet star mage robe\"\n      },\n      {\n        \"id\": \"armor_07\",\n        \"name\": \"狼骑锁甲\",\n        \"description\": \"wolf pelt chainmail\"\n      },\n      {\n        \"id\": \"armor_08\",\n        \"name\": \"骨卫胸甲\",\n        \"description\": \"ribcage bone cuirass\"\n      },\n      {\n        \"id\": \"armor_09\",\n        \"name\": \"炎魔肩铠\",\n        \"description\": \"obsidian spiked chest armor\"\n      },\n      {\n        \"id\": \"armor_10\",\n        \"name\": \"曙光礼服\",\n        \"description\": \"white gold cleric tunic\"\n      }\n    ]\n  },\n  {\n    \"id\": \"gloves\",\n    \"title\": \"护手\",\n    \"items\": [\n      {\n        \"id\": \"gloves_01\",\n        \"name\": \"龙炎铁拳\",\n        \"description\": \"red dragon fist gauntlet\"\n      },\n      {\n        \"id\": \"gloves_02\",\n        \"name\": \"鹰羽护腕\",\n        \"description\": \"bronze feather bracer\"\n      },\n      {\n        \"id\": \"gloves_03\",\n        \"name\": \"玄铁臂铠\",\n        \"description\": \"black iron vambrace\"\n      },\n      {\n        \"id\": \"gloves_04\",\n        \"name\": \"冰晶手套\",\n        \"description\": \"icy blue claw glove\"\n      },\n      {\n        \"id\": \"gloves_05\",\n        \"name\": \"圣裁护手\",\n        \"description\": \"gold paladin gauntlet\"\n      },\n      {\n        \"id\": \"gloves_06\",\n        \"name\": \"暮影腕刃\",\n        \"description\": \"assassin wrist blade\"\n      },\n      {\n        \"id\": \"gloves_07\",\n        \"name\": \"狩猎皮手套\",\n        \"description\": \"leather archery glove\"\n      },\n      {\n        \"id\": \"gloves_08\",\n        \"name\": \"邪骨爪\",\n        \"description\": \"skeletal claw gauntlet\"\n      },\n      {\n        \"id\": \"gloves_09\",\n        \"name\": \"星纹袖甲\",\n        \"description\": \"purple silk mage cuff\"\n      },\n      {\n        \"id\": \"gloves_10\",\n        \"name\": \"银狼拳套\",\n        \"description\": \"silver wolf knuckle glove\"\n      }\n    ]\n  },\n  {\n    \"id\": \"boots\",\n    \"title\": \"战靴\",\n    \"items\": [\n      {\n        \"id\": \"boots_01\",\n        \"name\": \"烈焰长靴\",\n        \"description\": \"red flame sabaton\"\n      },\n      {\n        \"id\": \"boots_02\",\n        \"name\": \"风羽飞靴\",\n        \"description\": \"winged ankle boot\"\n      },\n      {\n        \"id\": \"boots_03\",\n        \"name\": \"黑骑重靴\",\n        \"description\": \"black iron greave boot\"\n      },\n      {\n        \"id\": \"boots_04\",\n        \"name\": \"极地猎靴\",\n        \"description\": \"white fur boot\"\n      },\n      {\n        \"id\": \"boots_05\",\n        \"name\": \"战神金靴\",\n        \"description\": \"gold lion boot\"\n      },\n      {\n        \"id\": \"boots_06\",\n        \"name\": \"夜行绑靴\",\n        \"description\": \"violet wrapped rogue boot\"\n      },\n      {\n        \"id\": \"boots_07\",\n        \"name\": \"荆棘马靴\",\n        \"description\": \"spiked leather riding boot\"\n      },\n      {\n        \"id\": \"boots_08\",\n        \"name\": \"浪花短靴\",\n        \"description\": \"ocean blue scale boot\"\n      },\n      {\n        \"id\": \"boots_09\",\n        \"name\": \"荒原兽靴\",\n        \"description\": \"bear claw boot\"\n      },\n      {\n        \"id\": \"boots_10\",\n        \"name\": \"白银战靴\",\n        \"description\": \"silver knight sabaton\"\n      }\n    ]\n  },\n  {\n    \"id\": \"shields\",\n    \"title\": \"盾牌\",\n    \"items\": [\n      {\n        \"id\": \"shields_01\",\n        \"name\": \"狮鹫塔盾\",\n        \"description\": \"tall griffin tower shield\"\n      },\n      {\n        \"id\": \"shields_02\",\n        \"name\": \"寒霜圆盾\",\n        \"description\": \"ice round shield\"\n      },\n      {\n        \"id\": \"shields_03\",\n        \"name\": \"黑铁鸢盾\",\n        \"description\": \"dark iron kite shield\"\n      },\n      {\n        \"id\": \"shields_04\",\n        \"name\": \"玫瑰小盾\",\n        \"description\": \"rose buckler\"\n      },\n      {\n        \"id\": \"shields_05\",\n        \"name\": \"巨龙之壁\",\n        \"description\": \"dragon scale shield\"\n      },\n      {\n        \"id\": \"shields_06\",\n        \"name\": \"太阳圣盾\",\n        \"description\": \"gold sun shield\"\n      },\n      {\n        \"id\": \"shields_07\",\n        \"name\": \"骷髅骨盾\",\n        \"description\": \"skull bone shield\"\n      },\n      {\n        \"id\": \"shields_08\",\n        \"name\": \"北境木盾\",\n        \"description\": \"wooden viking shield\"\n      },\n      {\n        \"id\": \"shields_09\",\n        \"name\": \"碎星棱盾\",\n        \"description\": \"violet crystal diamond shield\"\n      },\n      {\n        \"id\": \"shields_10\",\n        \"name\": \"红莲守护\",\n        \"description\": \"red lotus heater shield\"\n      }\n    ]\n  },\n  {\n    \"id\": \"rings\",\n    \"title\": \"戒指\",\n    \"items\": [\n      {\n        \"id\": \"rings_01\",\n        \"name\": \"赤焰指环\",\n        \"description\": \"fire ruby ring\"\n      },\n      {\n        \"id\": \"rings_02\",\n        \"name\": \"冰魄钻戒\",\n        \"description\": \"frost diamond ring\"\n      },\n      {\n        \"id\": \"rings_03\",\n        \"name\": \"黑鸦骨戒\",\n        \"description\": \"onyx raven ring\"\n      },\n      {\n        \"id\": \"rings_04\",\n        \"name\": \"麒麟扳指\",\n        \"description\": \"amber signet thumb ring\"\n      },\n      {\n        \"id\": \"rings_05\",\n        \"name\": \"日耀金戒\",\n        \"description\": \"gold sun ring\"\n      },\n      {\n        \"id\": \"rings_06\",\n        \"name\": \"紫星之眼\",\n        \"description\": \"purple eye ring\"\n      },\n      {\n        \"id\": \"rings_07\",\n        \"name\": \"海王戒印\",\n        \"description\": \"blue trident ring\"\n      },\n      {\n        \"id\": \"rings_08\",\n        \"name\": \"荆棘血戒\",\n        \"description\": \"rose thorn ring\"\n      },\n      {\n        \"id\": \"rings_09\",\n        \"name\": \"骸骨戒指\",\n        \"description\": \"silver skull ring\"\n      },\n      {\n        \"id\": \"rings_10\",\n        \"name\": \"灵蛇指环\",\n        \"description\": \"twin serpent ring\"\n      }\n    ]\n  },\n  {\n    \"id\": \"amulets\",\n    \"title\": \"护符\",\n    \"items\": [\n      {\n        \"id\": \"amulets_01\",\n        \"name\": \"火凤坠饰\",\n        \"description\": \"ruby phoenix pendant\"\n      },\n      {\n        \"id\": \"amulets_02\",\n        \"name\": \"雪花之心\",\n        \"description\": \"snowflake medallion\"\n      },\n      {\n        \"id\": \"amulets_03\",\n        \"name\": \"死神印记\",\n        \"description\": \"black obsidian skull charm\"\n      },\n      {\n        \"id\": \"amulets_04\",\n        \"name\": \"巨兽獠牙\",\n        \"description\": \"wolf fang pendant\"\n      },\n      {\n        \"id\": \"amulets_05\",\n        \"name\": \"圣光十字\",\n        \"description\": \"gold templar cross\"\n      },\n      {\n        \"id\": \"amulets_06\",\n        \"name\": \"虚空之眼\",\n        \"description\": \"violet eye amulet\"\n      },\n      {\n        \"id\": \"amulets_07\",\n        \"name\": \"潮音海螺\",\n        \"description\": \"pearl shell charm\"\n      },\n      {\n        \"id\": \"amulets_08\",\n        \"name\": \"黑夜蝙蝠\",\n        \"description\": \"bat wing pendant\"\n      },\n      {\n        \"id\": \"amulets_09\",\n        \"name\": \"狮心勋章\",\n        \"description\": \"gold lion medallion\"\n      },\n      {\n        \"id\": \"amulets_10\",\n        \"name\": \"晨星罗盘\",\n        \"description\": \"silver star compass\"\n      }\n    ]\n  },\n  {\n    \"id\": \"arcane\",\n    \"title\": \"法器\",\n    \"items\": [\n      {\n        \"id\": \"arcane_01\",\n        \"name\": \"霜晶法杖\",\n        \"description\": \"sapphire ice staff\"\n      },\n      {\n        \"id\": \"arcane_02\",\n        \"name\": \"血契魔典\",\n        \"description\": \"clasped red grimoire\"\n      },\n      {\n        \"id\": \"arcane_03\",\n        \"name\": \"黎明权杖\",\n        \"description\": \"gold winged scepter\"\n      },\n      {\n        \"id\": \"arcane_04\",\n        \"name\": \"星轨法球\",\n        \"description\": \"purple crystal orb in stand\"\n      },\n      {\n        \"id\": \"arcane_05\",\n        \"name\": \"灰烬魔杖\",\n        \"description\": \"charred wand with fire tip\"\n      },\n      {\n        \"id\": \"arcane_06\",\n        \"name\": \"鬼面灯笼\",\n        \"description\": \"skull lantern\"\n      },\n      {\n        \"id\": \"arcane_07\",\n        \"name\": \"幻月法杖\",\n        \"description\": \"crescent moon staff\"\n      },\n      {\n        \"id\": \"arcane_08\",\n        \"name\": \"符文石板\",\n        \"description\": \"upright rune tablet\"\n      },\n      {\n        \"id\": \"arcane_09\",\n        \"name\": \"雷鸣法铃\",\n        \"description\": \"ornate bronze handbell\"\n      },\n      {\n        \"id\": \"arcane_10\",\n        \"name\": \"时砂之漏\",\n        \"description\": \"arcane hourglass\"\n      }\n    ]\n  }\n]\n"
BUNDLED_INVENTORY = "<!doctype html>\n<html lang=\"zh-CN\">\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'\">\n<title>装备图鉴 · Craft Flow</title>\n<style>\n:root{color-scheme:dark;--gold:#f4ce87;--muted:#a89f90;--edge:#675239;--serif:Georgia,\"Songti SC\",\"STSong\",\"SimSun\",serif}\n*{box-sizing:border-box}\nbody{margin:0;min-height:100vh;color:#f6ead5;background:radial-gradient(ellipse at 25% 34%,#202934,transparent 55%),#0c0f14;font:14px/1.55 \"PingFang SC\",\"Microsoft Yahei\",sans-serif}\nmain{width:min(1150px,calc(100% - 56px),calc(100svh + 300px));margin:auto;padding:clamp(18px,3vh,45px) 0}\nheader,.actions,.sub,.bar,.links,.drawer{display:flex;align-items:center;justify-content:space-between;gap:12px}\nheader{padding-bottom:15px;border-bottom:1px solid var(--edge);margin-bottom:20px}\nh1,h2,p{margin:0}\nh1,h2{font:600 32px/1.2 var(--serif);letter-spacing:.12em}\n.eyebrow{letter-spacing:.22em;font:12px/1.5 Georgia,serif;letter-spacing:.2em;color:var(--gold);margin-bottom:5px}\nb{font-weight:500;color:var(--gold)}\nbutton,select,a{color:inherit;font:inherit;cursor:pointer;text-decoration:none;border:1px solid var(--edge);background:#171c24;padding:8px 15px;border-radius:4px}\nbutton:hover,select:hover,a:hover{border-color:var(--gold);color:var(--gold)}\n:focus-visible{outline:2px solid var(--gold);outline-offset:2px}\n.content{display:grid;grid-template-columns:minmax(310px, .55fr) 1fr;gap:clamp(20px,3vw,42px)}\naside{align-self:start;position:sticky;top:14px;background:linear-gradient(160deg,#202733,#10141c);border:1px solid var(--edge);box-shadow:inset 0 0 0 5px #121720,inset 0 0 0 6px #594a35;padding:22px}\n.sub,.bar,.drawer{font-size:12px;color:var(--muted);letter-spacing:.08em}\n.sub{font:14px Georgia;color:var(--gold);margin:0 0 12px;gap:8px}\n.sub:after,.sub:before{content:\"\";height:1px;background:var(--edge);flex:1}\n#display{position:relative;isolation:isolate;display:grid;place-items:center;height:clamp(218px,33vh,348px);background:radial-gradient(closest-side,#564431aa,transparent);margin:4px 0 10px;overflow:hidden}\n#display.light{background:#f2eadc}\n#display.check{background:repeating-conic-gradient(#75808a 0% 25%,#525965 0% 50%) center/20px 20px}\n#display svg{position:absolute;z-index:-1;width:100%;height:100%;color:#a2814a;opacity:.65}\n#display:not([class=\"\"]) svg{display:none}\n#hero{object-fit:contain;width:100%;height:100%;position:absolute;padding:4%;filter:drop-shadow(0 10px 8px #0009)}\n#display.light #hero,#display.check #hero{filter:none}\n#hero.enter{animation:appear .28s ease-out}\n@keyframes appear{from{opacity:.3;transform:scale(.76) rotate(-8deg)}}\n.swatch{display:flex;gap:7px;justify-content:center;margin:5px 0 17px}\n.swatch button{border-radius:50%;width:19px;height:19px;padding:0}\n.swatch [aria-pressed=true]{outline:1px solid var(--gold);outline-offset:2px}\nh2{text-align:center;font-size:clamp(21px,2.3vw,30px)}\n#kind{font-size:12px;color:var(--muted);margin:7px 0 16px;text-align:center;letter-spacing:.08em}\n.links>*{flex:1;text-align:center;padding:9px 3px}\n#wear{background:linear-gradient(#f9d997,#c6944d);border-color:#f3d399;font-weight:600;color:#221b11}\n#wear:hover{filter:brightness(1.12)}\n.drawer{border-top:1px solid #4b453a;padding-top:16px;margin:17px 0 8px}\n#rack,#grid{display:grid;grid-template-columns:repeat(10,minmax(0,1fr));gap:clamp(4px,.45vw,7px)}\n#rack{grid-template-columns:repeat(5,1fr);gap:5px}\n.tile,#rack>*{aspect-ratio:1;padding:0;position:relative;display:grid;place-items:center;background:radial-gradient(ellipse at 50% 90%,#2c333f,#181f29 70%);border:1px solid #42464c;box-shadow:inset 0 0 0 2px #11151c;border-radius:4px}\n#rack>*{display:grid;place-items:center;background:#10141b;border-color:#393a3b;font-size:10px;color:#938978}\n.tile img,#rack img{display:block;width:98%;height:98%;object-fit:contain;position:absolute;pointer-events:none}\n.tile:hover,.tile:focus-visible{border-color:#d2b479;z-index:3}\n.tile:hover img{transform:scale(1.12)}\n.tile:hover:after{position:absolute;content:attr(aria-label);bottom:100%;white-space:nowrap;background:#080c11f5;color:var(--gold);border:1px solid #79603b;padding:4px 8px;font-size:12px;pointer-events:none}\n.tile[aria-pressed=true]{border-color:#ffe4a0;box-shadow:0 0 12px #f2b23d4a,inset 0 0 0 2px #775b31;background:radial-gradient(#715128,#352e25)}\n.tile.worn:before{content:\"◆\";color:#81f7df;position:absolute;right:3px;top:0;font-size:11px;z-index:1;text-shadow:0 1px 4px #000}\n#grid.play .tile{animation:reveal .33s cubic-bezier(.1,.72,.32,1) backwards;animation-delay:var(--delay)}\n@keyframes reveal{from{opacity:0;transform:translateY(-10px) scale(1.2);filter:brightness(4)}}\n.bar{margin:10px 0 0;letter-spacing:.02em}\n#count{font:20px Georgia;white-space:nowrap}\n@media(max-height:815px) and (min-width:861px){aside{padding:16px}#display{height:26vh}.swatch{margin-bottom:12px}#rack{grid-template-columns:repeat(10,1fr);gap:2px}#rack span{font-size:0}.drawer{padding-top:9px;margin-top:12px}main{width:min(96%,calc(100svh + 200px))}}\n@media(max-width:860px){\nmain{width:min(96%,650px);padding:12px 0}.content{grid-template-columns:1fr;gap:14px}\nheader{margin-bottom:12px;padding:0 2px 10px}.eyebrow{font-size:10px}h1{font-size:25px}#count{display:none}\n.actions{gap:6px}button,select,a{padding:7px 8px;font-size:13px}select{max-width:107px}\naside{display:grid;grid-template-columns:37% 1fr;align-items:center;gap:4px;padding:14px;z-index:4;top:0}\n#display{grid-row:1/5;grid-column:1;height:125px;margin:0}.swatch{grid-row:5;grid-column:1;margin:2px 0}\n.sub{margin:0;font-size:11px}#kind{font-size:11px;margin:0}.links{gap:6px}.links>*{padding:6px 2px}\n.drawer{margin:0;border:0;padding:0;font-size:10px}\n#rack{grid-column:1/-1;grid-template-columns:repeat(10,1fr);gap:3px}#rack span{font-size:0}\n.bar{font-size:10px}.tile:hover:after{display:none}}\n@media(max-width:570px){#grid{grid-template-columns:repeat(5,1fr)}.eyebrow{font-size:9px;letter-spacing:.1em}}\n@media(prefers-reduced-motion:reduce){*{animation:none!important}}\n</style>\n<main>\n<header>\n<div><div class=\"eyebrow\">CRAFT FLOW &nbsp; / &nbsp; ARMORY</div><h1>装备图鉴</h1></div>\n<div class=\"actions\"><b id=\"count\"></b><select id=\"group\" aria-label=\"装备分类\"><option value=\"\">全部装备</option></select><button id=\"replay\">↻ 入库回放</button></div>\n</header>\n<div class=\"content\">\n<aside>\n<div class=\"sub\" id=\"number\"></div>\n<div id=\"display\" class=\"\">\n<svg viewBox=\"0 0 300 300\" fill=\"none\" stroke=\"currentColor\" aria-hidden=\"true\">\n<circle cx=\"150\" cy=\"150\" r=\"133\"/><circle cx=\"150\" cy=\"150\" r=\"125\" stroke-dasharray=\"1 6\" stroke-width=\"5\"/>\n<circle cx=\"150\" cy=\"150\" r=\"119\"/><path d=\"M150 2 261 150 150 298 39 150Z M2 150 150 39 298 150 150 261Z\" opacity=\".6\"/>\n<path d=\"M150 1l5 14-5 14-5-14zM150 299l5-14-5-14-5 14z M1 150l14-5 14 5-14 5z M299 150l-14-5-14 5 14 5z\" fill=\"currentColor\"/>\n</svg><img alt=\"\" id=\"hero\">\n</div>\n<div class=\"swatch\"><button title=\"暗色背景\" aria-label=\"暗色背景\" data-bg=\"\" aria-pressed=\"true\"></button><button title=\"浅色背景\" aria-label=\"浅色背景\" data-bg=\"light\" style=\"background:#f2eadc\"></button><button title=\"透明网格\" aria-label=\"透明网格\" data-bg=\"check\" style=\"background:repeating-conic-gradient(#bbb 0% 25%,#777 0% 50%) center/10px 10px\"></button></div>\n<h2 id=\"name\" aria-live=\"polite\"></h2>\n<p id=\"kind\"></p>\n<div class=\"links\"><button id=\"wear\">装备</button><a id=\"download\">保存 PNG</a></div>\n<div class=\"drawer\"><span>试穿栏</span><span id=\"worn\"></span></div><div id=\"rack\"></div>\n</aside>\n<section><div id=\"grid\"></div><div class=\"bar\"><span>单击查看 · 双击装备或卸下</span><span>256 × 256 &nbsp; / &nbsp; RGBA</span></div></section>\n</div>\n</main>\n<script>\nconst items=__ITEMS__;\nconst $=id=>document.getElementById(id);\nconst groups=new Map(items.map(item=>[item.group,item.category]));\nconst equipped=new Map();\nconst src=item=>'data:image/png;base64,'+item.png;\nlet active=items.find(i=>i.id==='helms_04')||items[0];\nfor(const [group,title] of groups)$('group').add(new Option(title,group));\nfunction refresh(){\n  $('wear').textContent=equipped.get(active.group)===active?'卸下':equipped.has(active.group)?'替换装备':'装备';\n  $('worn').textContent=equipped.size+' / '+groups.size;\n  $('rack').replaceChildren();\n  for(const [group,title] of groups){\n    const item=equipped.get(group);\n    const slot=document.createElement(item?'button':'span');\n    slot.title=title;\n    if(item){\n      const image=new Image();image.src=src(item);image.alt=item.name;\n      slot.append(image);slot.onclick=()=>{$('group').value='';active=item;render()};\n    }else slot.textContent=title.slice(0,2);\n    $('rack').append(slot);\n  }\n  for(const tile of $('grid').children){\n    tile.setAttribute('aria-pressed',tile.id===active.id);\n    tile.classList.toggle('worn',equipped.get(tile.dataset.group)?.id===tile.id);\n  }\n}\nfunction select(item){\n  active=item;\n  $('hero').src=src(item);$('hero').alt=item.name;\n  $('hero').className='';void $('hero').offsetWidth;$('hero').className='enter';\n  $('name').textContent=item.name;\n  $('number').textContent='Nº '+String(items.indexOf(item)+1).padStart(3,'0')+'  /  '+item.id.toUpperCase();\n  $('kind').textContent=item.category+(item.issues.length?' · 需复核':'');\n  $('download').download=item.id+'.png';$('download').href=src(item);\n  refresh();\n}\nfunction equip(){\n  if(equipped.get(active.group)===active)equipped.delete(active.group);\n  else equipped.set(active.group,active);\n  refresh();\n}\nfunction render(replay=false){\n  const list=items.filter(i=>!$('group').value||i.group===$('group').value);\n  $('count').textContent=list.length+' / '+items.length;\n  $('grid').classList.toggle('play',replay);\n  $('grid').replaceChildren();\n  list.forEach((item,index)=>{\n    const tile=document.createElement('button');\n    tile.className='tile';tile.id=item.id;tile.dataset.group=item.group;\n    tile.setAttribute('aria-label',item.name);\n    tile.style.setProperty('--delay',index*27+'ms');\n    const img=new Image();img.src=src(item);img.alt='';\n    tile.append(img);tile.onclick=()=>select(item);tile.ondblclick=equip;\n    $('grid').append(tile);\n  });\n  select(list.includes(active)?active:list[0]);\n}\n$('group').onchange=()=>render();\n$('replay').onclick=()=>render(true);\n$('wear').onclick=equip;\nfor(const sw of document.querySelectorAll('[data-bg]'))sw.onclick=()=>{\n  $('display').className=sw.dataset.bg;\n  for(const other of document.querySelectorAll('[data-bg]'))other.setAttribute('aria-pressed',other===sw);\n};\nrender();\n</script>\n</html>\n"
HERE = Path(__file__).resolve().parent
CATEGORIES = ("blades", "ranged", "helms", "armor", "gloves", "boots",
              "shields", "rings", "amulets", "arcane")
SIZE = 256
GAP = 12


def sheets(ctx):
    """Use only this run's pre-step outputs, never a previous project layer."""
    catalog = json.loads(BUNDLED_CATALOG or (HERE / "catalog.json").read_text(encoding="utf-8"))
    groups = {group["id"]: group for group in catalog}
    sources = []
    seen = set()
    for key in CATEGORIES:
        group = groups[key]
        if [item["id"] for item in group["items"]] != [f"{key}_{i:02d}" for i in range(1, 11)]:
            raise ValueError(f"{key} 装备清单编号错误。")
        path = ((ctx.get("preSteps") or {}).get(key) or {}).get("path")
        if not isinstance(path, str) or not path.strip() or not Path(path).is_file():
            raise ValueError(f"{key} 缺少装备原图，未打包。")
        source = Path(path).resolve()
        if source in seen:
            raise ValueError(f"{key} 重复使用原图，请按分类分别提供。")
        seen.add(source)
        sources.append((group, source))
    return sources


def keyed_image(source):
    """Preserve alpha on transparent originals and remove chroma spill on JPEGs."""
    with Image.open(source) as original:
        if (original.format not in ("PNG", "JPEG", "WEBP")
                or original.width * original.height > 18_000_000
                or getattr(original, "is_animated", False)):
            raise ValueError("需要 1800 万像素以内的静态 PNG、JPEG 或 WebP。")
        im = ImageOps.exif_transpose(original).convert("RGBA")
    if im.width < 500 or im.height < 200:
        raise ValueError("原图太小，请取回原始尺寸。")
    r, g, b, a = im.split()
    if a.histogram()[0] > im.width * im.height * .25:
        return im
    peak = ImageChops.lighter(r, b)
    spill = ImageChops.subtract(g, peak)
    matte = spill.point(lambda x: 255 - (x - 15) * 255 / 182)
    if matte.histogram()[0] < im.width * im.height * .22:
        raise ValueError("未识别到绿幕或透明底，请检查原图。")
    green = ImageChops.darker(g, peak.point(lambda x: x + 3))
    return Image.merge("RGBA", (r, green, b, ImageChops.darker(a, matte)))


def divisions(mask, axis, count):
    """Find wide gutters near the intended divisions. Never cut across occupied pixels."""
    occupied = mask.getprojection()[axis]
    stride = len(occupied) / count
    # Well-separated extra objects are a malformed sheet, not a compound icon.
    bands = sum(1 for value, band in groupby(occupied)
                if value and sum(band) >= stride * .25)
    if bands > count:
        raise ValueError("检测到多余格子，请使用 5 列 × 2 行的原图。")
    edges = [0]
    for i in range(1, count):
        mid = stride * i
        j, hi = round(mid - stride * .38), round(mid + stride * .38)
        gaps = []
        while j < hi:
            if occupied[j]:
                j += 1
                continue
            start = j
            while j < hi and not occupied[j]:
                j += 1
            if j - start >= 3:
                center = (start + j) // 2
                gaps.append((abs(mid - center) - min(stride * .18, j - start) * .7, center))
        if not gaps:
            raise ValueError("无法找到安全的切分间隙，请检查装备是否跨格。")
        edges.append(min(gaps)[1])
    return edges + [len(occupied)]


def split_sheet(file):
    img = keyed_image(file)
    mask = img.getchannel("A").point(lambda x: 255 if x > 125 else 0)
    # A small opening suppresses JPEG speckle for detection only, preserving thin details.
    measure = mask.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MaxFilter(3))
    ys = divisions(measure, 1, 2)
    for top, bottom in zip(ys, ys[1:]):
        xs = divisions(measure.crop((0, top, img.width, bottom)), 0, 5)
        for left, right in zip(xs, xs[1:]):
            rect = (left, top, right, bottom)
            m = mask.crop(rect)
            bounds = m.getbbox()
            if not bounds or m.histogram()[255] < img.width * img.height * .001:
                raise ValueError(f"在 {rect} 检测到空格。")
            x, y, xx, yy = bounds
            if min(x, y, m.width - xx, m.height - yy) <= 2:
                raise ValueError(f"在 {rect} 检测到触边或跨格。")
            if xx - x < img.width * .05 or yy - y < img.height * .075:
                raise ValueError(f"在 {rect} 检测到异常小的装备。")
            # Keep the antialiased fringe and resample in premultiplied alpha.
            trimmed = img.crop((left + x - 2, top + y - 2, left + xx + 2, top + yy + 2))
            icon = ImageOps.contain(trimmed.convert("RGBa"), (SIZE - GAP * 2,) * 2,
                                    Resampling.LANCZOS).convert("RGBA")
            tile = Image.new("RGBA", (SIZE, SIZE))
            tile.paste(icon, ((SIZE - icon.width) // 2, (SIZE - icon.height) // 2))
            yield tile, rect


def write_json(out, data):
    out.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def export(dest, sources):
    (dest / "icons").mkdir()
    atlas = Image.new("RGBA", (SIZE * 10, SIZE * len(sources)))
    preview = Image.new("RGB", (1440, len(sources) * 144), (16, 19, 26))
    draw = ImageDraw.Draw(preview)
    items, fingerprints = [], {}
    for row, (group, source) in enumerate(sources):
        key = group["id"]
        try:
            tiles = list(split_sheet(source))
        except (OSError, ValueError, Image.DecompressionBombError) as error:
            raise ValueError(f"{key} 切图失败。{error}") from error
        for col, (icon, rect) in enumerate(tiles):
            info = group["items"][col]
            item_id = info["id"]
            file = f"icons/{item_id}.png"
            fingerprint = hashlib.sha256(icon.tobytes()).digest()
            if fingerprint in fingerprints:
                raise ValueError(f"{item_id} 与 {fingerprints[fingerprint]} 重复，请复核原图。")
            fingerprints[fingerprint] = item_id
            icon.save(dest / file)
            atlas.paste(icon, (col * SIZE, row * SIZE))
            px, py = col * 144, row * 144
            draw.rounded_rectangle((px + 4, py + 4, px + 139, py + 139), radius=10,
                                   fill=(33, 39, 51), outline="#414958", width=2)
            small = icon.resize((138, 138), Resampling.LANCZOS)
            preview.paste(small, (px + 3, py + 3), small)
            items.append(dict(id=item_id, name=info["name"], category=group["title"],
                              group=key, description=info["description"], file=file,
                              sourceRect=rect, frame=dict(x=col * SIZE, y=row * SIZE,
                                                          w=SIZE, h=SIZE), issues=[]))
    if len(items) != 100:
        raise ValueError("未得到完整的 100 件装备，已停止打包。")
    atlas.save(dest / "atlas.png")
    preview.save(dest / "preview.jpg", quality=95, subsampling=0)
    write_json(dest / "items.json", dict(version=1, atlas="atlas.png", width=atlas.width,
                                         height=atlas.height, items=items))
    # Embed only safe catalog fields, never paths or untrusted template markup.
    gallery = [{**item, "png": base64.b64encode((dest / item["file"]).read_bytes()).decode("ascii")}
               for item in items]
    template = BUNDLED_INVENTORY or (HERE / "inventory.html").read_text(encoding="utf-8")
    data = json.dumps(gallery, separators=(",", ":")).replace("<", r"\u003c")
    (dest / "inventory.html").write_text(template.replace("__ITEMS__", data), encoding="utf-8")
    with zipfile.ZipFile(dest / "equipment.zip", "x", compression=zipfile.ZIP_DEFLATED) as archive:
        for name in ["atlas.png", "items.json", "preview.jpg"] + [item["file"] for item in items]:
            archive.write(dest / name, name)


def run(ctx):
    sources = sheets(ctx)
    root = Path(ctx["outputDir"])
    dest = root / "equipment"
    if dest.exists():
        raise ValueError("本次运行目录已有装备包，请使用新的运行目录。")
    # A failed or partial export must not leave a usable-looking ZIP or result.
    with tempfile.TemporaryDirectory(prefix=".building-", dir=root) as temporary:
        staging = Path(temporary) / "equipment"
        staging.mkdir()
        export(staging, sources)
        staging.rename(dest)
    files = [("file", "equipment.zip"), ("file", "inventory.html"), ("file", "items.json"),
             ("image", "atlas.png"), ("image", "preview.jpg")]
    write_json(Path(ctx["resultPath"]), dict(
        summary="已导出 100 件透明装备、图集与离线图鉴。请对照画面核对命名和顺序。",
        previewImagePath=str(dest / "preview.jpg"), nextModule="flows",
        outputs=[dict(kind=kind, path=str(dest / name), label=name) for kind, name in files],
    ))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--context", type=Path)
    mode.add_argument("--check-sheet", type=Path)
    args = parser.parse_args()
    try:
        if args.check_sheet is not None:
            if len({icon.tobytes() for icon, _ in split_sheet(args.check_sheet)}) != 10:
                raise ValueError("原图必须包含 10 件不同装备。")
        else:
            run(json.loads(args.context.read_text(encoding="utf-8")))
    except (OSError, ValueError, KeyError) as error:
        raise SystemExit(str(error)) from error
