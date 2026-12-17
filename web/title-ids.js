// Offline game-name -> console + title ID detector. The built-in list is a
// convenience: IDs read from meta.xml, control.nacp or a hex ID in the folder
// path always take priority, and the Game ID stays editable in the UI.

const W = "WiiU";
const S = "Switch";
const C = "3DS";
const G = "GameCube_Wii";

// [console, display name, aliases[], { region: titleId } | titleId]
export const GAME_TITLES = [
  [W, "Yoshi's Woolly World", ["yww", "yoshis woolly world", "yoshi woolly world", "yoshis wooly world"], { USA: "0005000010184D00" }],
  [W, "Mario Kart 8", ["mk8", "mario kart 8"], { USA: "000500001010EC00", EUR: "000500001010ED00", JPN: "000500001010EB00" }],
  [W, "Splatoon", ["splatoon", "splatoon 1", "spl1"], { USA: "0005000010176900", EUR: "0005000010176A00", JPN: "0005000010162B00" }],
  [W, "Super Smash Bros. for Wii U", ["smash 4", "smash wii u", "ssb4", "super smash bros for wii u", "sm4sh"], { USA: "0005000010144F00", EUR: "0005000010145000", JPN: "0005000010110E00" }],
  [W, "The Legend of Zelda: Breath of the Wild (Wii U)", ["botw wii u", "breath of the wild wii u", "zelda breath of the wild wii u"], { USA: "00050000101C9400", EUR: "00050000101C9500", JPN: "00050000101C9300" }],
  [W, "Super Mario 3D World", ["sm3dw", "super mario 3d world", "3d world"], { USA: "0005000010145D00", EUR: "0005000010145C00", JPN: "0005000010106100" }],
  [W, "Super Mario Maker", ["smm", "super mario maker", "mario maker"], { USA: "000500001018DD00", EUR: "000500001018DE00", JPN: "000500001018DC00" }],
  [W, "New Super Mario Bros. U", ["nsmbu", "new super mario bros u"], { USA: "0005000010101D00", EUR: "0005000010101E00", JPN: "0005000010101C00" }],
  [W, "The Legend of Zelda: The Wind Waker HD", ["wind waker hd", "twwhd", "wwhd"], { USA: "0005000010143500", EUR: "0005000010143600", JPN: "0005000010143400" }],
  [W, "Donkey Kong Country: Tropical Freeze (Wii U)", ["dkctf wii u", "tropical freeze wii u"], { USA: "0005000010137F00", EUR: "0005000010138300" }],
  [W, "Xenoblade Chronicles X", ["xcx", "xenoblade chronicles x", "xenoblade x"], { USA: "0005000010116100" }],
  [S, "The Legend of Zelda: Breath of the Wild", ["botw", "breath of the wild", "zelda breath of the wild", "zelda botw"], "01007EF00011E000"],
  [S, "The Legend of Zelda: Tears of the Kingdom", ["totk", "tears of the kingdom", "zelda tears of the kingdom"], "0100F2C0115B6000"],
  [S, "Super Mario Odyssey", ["smo", "super mario odyssey", "mario odyssey"], "0100000000010000"],
  [S, "Mario Kart 8 Deluxe", ["mk8d", "mk8dx", "mario kart 8 deluxe"], "0100152000022000"],
  [S, "Super Smash Bros. Ultimate", ["ssbu", "smash ultimate", "super smash bros ultimate", "smash bros ultimate"], "01006A800016E000"],
  [S, "Splatoon 2", ["splatoon 2", "spl2", "s2"], "01003BC0000A0000"],
  [S, "Splatoon 3", ["splatoon 3", "spl3", "s3"], "0100C2500FC20000"],
  [S, "Animal Crossing: New Horizons", ["acnh", "animal crossing new horizons", "animal crossing"], "01006F8002326000"],
  [S, "Super Mario 3D World + Bowser's Fury", ["sm3dwbf", "3d world bowsers fury", "super mario 3d world bowsers fury", "bowsers fury"], "010028600EBDA000"],
  [S, "Yoshi's Crafted World", ["ycw", "yoshis crafted world"], "01006000040C2000"],
  [S, "Kirby Star Allies", ["ksa", "kirby star allies"], "01007E3006DDA000"],
  [S, "Kirby and the Forgotten Land", ["kirby forgotten land", "kirby and the forgotten land", "kfl"], "01004D300C5AE000"],
  [S, "Luigi's Mansion 3", ["lm3", "luigis mansion 3"], "0100DCA0064A6000"],
  [S, "Pokémon Sword", ["pokemon sword", "swsh sword"], "0100ABF008968000"],
  [S, "Pokémon Shield", ["pokemon shield", "swsh shield"], "01008DB008C2C000"],
  [S, "Pokémon Scarlet", ["pokemon scarlet"], "0100A3D008C5C000"],
  [S, "Pokémon Violet", ["pokemon violet"], "01008F6008C5E000"],
  [S, "Pokémon Legends: Arceus", ["pla", "pokemon legends arceus", "legends arceus"], "01001F5010DFA000"],
  [S, "Xenoblade Chronicles 2", ["xc2", "xenoblade chronicles 2", "xenoblade 2"], "0100E95004038000"],
  [S, "Super Mario Maker 2", ["smm2", "super mario maker 2", "mario maker 2"], "01009B90006DC000"],
  [S, "New Super Mario Bros. U Deluxe", ["nsmbud", "new super mario bros u deluxe"], "0100EA80032EA000"],
  [S, "Captain Toad: Treasure Tracker", ["captain toad", "captain toad treasure tracker"], "01009BF0072D4000"],
  [S, "Donkey Kong Country: Tropical Freeze", ["dkctf", "tropical freeze", "donkey kong country tropical freeze"], "0100C1F0051B6000"],
  [S, "Fire Emblem: Three Houses", ["fe3h", "three houses", "fire emblem three houses"], "010055D009F78000"],
  [S, "Metroid Dread", ["metroid dread", "dread"], "010093801237C000"],
  [S, "Super Mario Party", ["smp", "super mario party"], "010036B0034E4000"],
  [S, "Mario Party Superstars", ["mario party superstars", "mps"], "01006FE013472000"],
  [S, "The Legend of Zelda: Link's Awakening", ["la", "links awakening", "zelda links awakening"], "01006BB00C6F0000"],
  [S, "The Legend of Zelda: Skyward Sword HD", ["sshd", "skyward sword hd", "skyward sword"], "01002DA013484000"],
  [S, "Super Mario Bros. Wonder", ["smbw", "mario wonder", "super mario bros wonder"], "010015100B514000"],
  [S, "Paper Mario: The Origami King", ["origami king", "paper mario the origami king", "pmtok"], "0100A3900C3E2000"],
  [S, "Pikmin 3 Deluxe", ["pikmin 3 deluxe", "p3d"], "0100F4C009322000"],
  [S, "Pikmin 4", ["pikmin 4"], "0100B7C00933A000"],
  [S, "Hyrule Warriors: Age of Calamity", ["aoc", "age of calamity", "hyrule warriors age of calamity"], "01002B00111A2000"],
  [S, "Mario + Rabbids Kingdom Battle", ["mario rabbids kingdom battle", "mario rabbids"], "010067300059A000"],
  [S, "Super Mario RPG (2023)", ["super mario rpg", "smrpg"], "0100BC0018138000"],
  [S, "Sonic Mania", ["sonic mania"], "01009AA000FAA000"],
  [S, "Minecraft", ["minecraft switch"], "0100D71004694000"],
  [S, "DOOM", ["doom 2016", "doom switch"], "0100416004C00000"],
  [S, "The Elder Scrolls V: Skyrim", ["skyrim", "elder scrolls skyrim"], "01000A10041EA000"],
  [S, "Huntdown", ["huntdown"], "0100EBA004726000"],
  [S, "Stardew Valley", ["stardew", "stardew valley"], "0100E65002BB8000"],
  [S, "Hollow Knight", ["hollow knight"], "0100633007D48000"],
  [S, "Hyrule Warriors: Definitive Edition", ["hyrule warriors definitive edition", "hw definitive"], "0100AE00096EA000"],
  [S, "Dragon Ball FighterZ", ["dbfz", "dragon ball fighterz"], "0100A250097F0000"],
  [S, "Celeste", ["celeste"], "01002B30028F6000"],
  [S, "Dead Cells", ["dead cells"], "0100646009FBE000"],
  [S, "Undertale", ["undertale"], "010080B00AD66000"],
  [S, "Diablo III: Eternal Collection", ["diablo 3", "diablo iii eternal collection"], "01001B300B9BE000"],
  [S, "Untitled Goose Game", ["untitled goose game", "goose game"], "010082400BCC6000"],
  [S, "Cuphead", ["cuphead"], "0100A5C00D162000"],
  [S, "Tetris 99", ["tetris 99"], "010040600C5CE000"],
  [S, "Astral Chain", ["astral chain", "astralchain"], "01007300020FA000"],
  [S, "The Witcher 3: Wild Hunt", ["witcher 3", "witcher three"], "0100BFE00E9CA000"],
  [S, "Dragon Quest XI S", ["dq11s", "dragon quest xi s"], "01006C300E9F0000"],
  [S, "Monster Hunter Rise", ["mhr", "monster hunter rise"], "0100B04011742000"],
  [S, "Subnautica", ["subnautica"], "0100429011144000"],
  [S, "Hades", ["hades"], "0100535012974000"],
  [S, "Mario + Rabbids Sparks of Hope", ["mario rabbids sparks of hope", "sparks of hope"], "0100317013770000"],
  [S, "Sonic Frontiers", ["sonic frontiers"], "01004AD014BF0000"],
  [S, "Persona 5 Royal", ["p5r", "persona 5 royal"], "01005CA01580E000"],
  [S, "Tunic", ["tunic"], "0100DA801624E000"],
  [S, "Sea of Stars", ["sea of stars"], "01008C0016544000"],
  [S, "Fire Emblem Warriors: Three Hopes", ["three hopes", "fe warriors three hopes"], "010071F0143EA000"],
  [S, "Prince of Persia: The Lost Crown", ["prince of persia lost crown", "lost crown"], "0100210019428000"],
  [S, "Octopath Traveler II", ["octopath 2", "octopath traveler 2"], "0100A3501946E000"],
  [S, "Dave the Diver", ["dave the diver"], "010097F018538000"],
  [S, "Fire Emblem Warriors", ["fire emblem warriors", "few"], "0100F15003E64000"],
  [S, "Overcooked! 2", ["overcooked 2"], "01006FD0080B2000"],
  [S, "A Hat in Time", ["hat in time"], "010056E00853A000"],
  [S, "Baba Is You", ["baba is you"], "01002CD00A51C000"],
  [S, "Marvel Ultimate Alliance 3: The Black Order", ["mua3", "marvel ultimate alliance 3"], "010060700AC50000"],
  [S, "The Long Dark", ["long dark"], "01007A700A87C000"],
  [S, "Taiko no Tatsujin: Drum 'n' Fun!", ["taiko drum n fun", "taiko switch"], "01002C000B552000"],
  [S, "The Messenger", ["the messenger"], "0100DC300AC78000"],
  [S, "Mortal Kombat 11", ["mk11", "mortal kombat 11"], "0100F2200C984000"],
  [S, "A Short Hike", ["a short hike"], "01004890117B2000"],
  [S, "Shin Megami Tensei V", ["smt v", "shin megami tensei 5"], "010063B012DC6000"],
  [S, "Ori and the Will of the Wisps", ["ori will of the wisps", "ori 2"], "01008DD013200000"],
  [S, "Unpacking", ["unpacking game"], "0100701015846000"],
  [S, "Sonic Origins", ["sonic origins"], "01009FB016286000"],
  [S, "DREDGE", ["dredge"], "01008CD0172D6000"],
  [S, "NBA 2K23", ["nba 2k23"], "0100ACA017E4E000"],
  [S, "Red Dead Redemption", ["red dead redemption", "rdr switch"], "01007820196A6000"],
  [S, "Vampire Survivors", ["vampire survivors"], "010089A0197E4000"],
  [S, "Persona 4 Golden", ["p4g", "persona 4 golden"], "010062B01525C000"],
  [S, "Balatro", ["balatro"], "0100CD801CE5E000"],
  [S, "Blaster Master Zero", ["blaster master zero", "bmz"], "0100225000FEE000"],
  [S, "Just Dance 2017", ["just dance 2017", "jd2017"], "0100BCE000598000"],
  [S, "The Binding of Isaac: Afterbirth+", ["binding of isaac", "isaac afterbirth plus"], "010021C000B6A000"],
  [S, "I Am Setsuna", ["setsuna"], "0100849000BDA000"],
  [S, "FAST RMX", ["fast rmx"], "01009510001CA000"],
  [S, "Puyo Puyo Tetris", ["puyo tetris"], "010073C001D5E000"],
  [S, "Super Bomberman R", ["bomberman r", "super bomberman r"], "01007AD00013E000"],
  [S, "Shovel Knight: Specter of Torment", ["specter of torment"], "01001180021FA000"],
  [S, "Shovel Knight: Treasure Trove", ["shovel knight", "treasure trove"], "010057D0021E8000"],
  [S, "Vroom in the Night Sky", ["vroom in the night sky"], "01004E90028A2000"],
  [S, "Snake Pass", ["snake pass"], "0100C0F0020E8000"],
  [S, "1-2-Switch", ["1 2 switch", "one two switch"], "01000320000CC000"],
  [S, "Snipperclips", ["snipperclips"], "0100704000B3A000"],
  [S, "Human Resource Machine", ["human resource machine", "hrm"], "0100701001D92000"],
  [S, "VOEZ", ["voez"], "0100A7F002830000"],
  [S, "Othello", ["othello switch"], "0100902001014000"],
  [S, "New Frontier Days: Founding Pioneers", ["new frontier days"], "01004C200100E000"],
  [S, "Little Inferno", ["little inferno"], "0100B18001D8E000"],
  [S, "TumbleSeed", ["tumbleseed"], "01004B1001D22000"],
  [S, "World of Goo", ["world of goo"], "010009E001D90000"],
  [S, "The Jackbox Party Pack 3", ["jackbox 3", "jackbox party pack 3"], "0100CC80013D6000"],
  [S, "Has-Been Heroes", ["has been heroes"], "0100E29001298000"],
  [S, "Ultra Street Fighter II: The Final Challengers", ["street fighter 2 switch", "ultra street fighter ii"], "01007330027EE000"],
  [S, "LEGO City Undercover", ["lego city undercover"], "01003A30012C0000"],
  [S, "Disgaea 5 Complete", ["disgaea 5"], "01005700031AE000"],
  [S, "Wonder Boy: The Dragon's Trap", ["wonder boy dragons trap"], "0100A6300150C000"],
  [S, "Pocket Rumble", ["pocket rumble"], "01007C600294E000"],
  [S, "Graceful Explosion Machine", ["graceful explosion machine", "gem switch"], "01004D10020F2000"],
  [S, "Fate/EXTELLA: The Umbral Star", ["fate extella", "extella"], "010053E002EA2000"],
  [S, "Astro Duel Deluxe", ["astro duel deluxe"], "0100F0400351C000"],
  [S, "UNO", ["uno switch"], "01005AA00372A000"],
  [S, "Minecraft: Nintendo Switch Edition", ["minecraft switch edition"], "01006BD001E06000"],
  [S, "Thumper", ["thumper"], "01006F6002840000"],
  [S, "Mr. Shifty", ["mr shifty"], "010031F002B66000"],
  [S, "ARMS", ["arms"], "01009B500007C000"],
  [S, "League of Evil", ["league of evil"], "01009C100390E000"],
  [S, "Zero Zero Zero Zero", ["zero zero zero zero"], "010010500390C000"],
  [S, "KAMIKO", ["kamiko"], "010085300314E000"],
  [S, "Conga Master Party!", ["conga master party"], "01007EF00399C000"],
  [S, "NBA Playgrounds", ["nba playgrounds"], "010002900294A000"],
  [S, "Dimension Drive", ["dimension drive"], "0100401003A0C000"],
  [S, "Putty Pals", ["putty pals"], "010049E003748000"],
  [S, "Elliot Quest", ["elliot quest"], "0100128003A24000"],
  [S, "Minecraft: Story Mode - The Complete Adventure", ["minecraft story mode"], "010059C002AC2000"],
  [S, "Cartoon Network: Battle Crashers", ["battle crashers"], "010010B003A26000"],
  [S, "The Fall Part 2: Unbound", ["the fall part 2", "the fall unbound"], "01003E5002320000"],
  [S, "LOST SPHEAR", ["lost sphear"], "010077B0038B2000"],
  [S, "Pokémon: Let's Go, Pikachu!", ["pokemon lets go pikachu", "lets go pikachu"], "010003F003A34000"],
  [S, "Pokémon: Let's Go, Eevee!", ["pokemon lets go eevee", "lets go eevee"], "0100187003A36000"],
  [S, "Oceanhorn: Monster of Uncharted Seas", ["oceanhorn"], "01007D7001D0E000"],
  [S, "Rocket League", ["rocket league"], "01005EE0036EC000"],
  [S, "Cars 3: Driven to Win", ["cars 3 driven to win"], "01008D1001512000"],
  [S, "Cave Story+", ["cave story plus"], "0100B7D0022EE000"],
  [S, "Thimbleweed Park", ["thimbleweed park"], "01009BD003B36000"],
  [S, "Use Your Words", ["use your words"], "01007C0003AEC000"],
  [S, "GoNNER", ["gonner"], "01007C2002B3C000"],
  [S, "Slime-san", ["slime san"], "0100112003B8A000"],
  [S, "INVERSUS Deluxe", ["inversus deluxe"], "01001D0003B96000"],
  [S, "Aces of the Luftwaffe: Squadron", ["aces of the luftwaffe"], "0100B28003440000"],
  [S, "BOOST BEAST", ["boost beast"], "0100766003E5C000"],
  [S, "Shephy", ["shephy"], "010040B003E5E000"],
  [S, "IRONCAST", ["ironcast"], "01004DB003E6A000"],
  [S, "Morphies Law", ["morphies law"], "01005DA003E6E000"],
  [S, "Splasher", ["splasher"], "0100FF9003F10000"],
  [S, "MIGHTY GUNVOLT BURST", ["mighty gunvolt burst"], "01000E2003FA0000"],
  [S, "Azure Striker GUNVOLT: STRIKER PACK", ["azure striker gunvolt", "gunvolt striker pack"], "0100192003FA4000"],
  [S, "Syberia", ["syberia"], "0100421003FD4000"],
  [S, "Syberia 2", ["syberia 2"], "010028C003FD6000"],
  [S, "Gear.Club Unlimited", ["gear club unlimited"], "010065E003FD8000"],
  [C, "Mario Kart 7", ["mk7", "mario kart 7"], { USA: "0004000000030800", EUR: "0004000000030700", JPN: "0004000000030600" }],
  [C, "Super Smash Bros. for Nintendo 3DS", ["smash 3ds", "ssb3ds", "super smash bros for 3ds"], { USA: "00040000000EDF00", EUR: "00040000000EE000" }],
  [C, "Pokémon X", ["pokemon x"], "0004000000055D00"],
  [C, "Pokémon Y", ["pokemon y"], "0004000000055E00"],
  [C, "Pokémon Omega Ruby", ["pokemon omega ruby", "omega ruby", "oras or"], "000400000011C400"],
  [C, "Pokémon Alpha Sapphire", ["pokemon alpha sapphire", "alpha sapphire", "oras as"], "000400000011C500"],
  [C, "Pokémon Sun", ["pokemon sun"], "0004000000164800"],
  [C, "Pokémon Moon", ["pokemon moon"], "0004000000175E00"],
  [C, "Pokémon Ultra Sun", ["pokemon ultra sun", "ultra sun"], "00040000001B5000"],
  [C, "Pokémon Ultra Moon", ["pokemon ultra moon", "ultra moon"], "00040000001B5100"],
  [C, "Animal Crossing: New Leaf", ["acnl", "animal crossing new leaf", "new leaf"], { USA: "0004000000086300", EUR: "0004000000086400" }],
  [C, "Super Mario 3D Land", ["sm3dl", "super mario 3d land", "3d land"], { USA: "0004000000054100", EUR: "0004000000053F00" }],
  [C, "The Legend of Zelda: Ocarina of Time 3D", ["oot3d", "ocarina of time 3d"], { USA: "0004000000033500", EUR: "0004000000033600" }],
  [C, "The Legend of Zelda: Majora's Mask 3D", ["mm3d", "majoras mask 3d"], { USA: "0004000000125500" }],
  [C, "New Super Mario Bros. 2", ["nsmb2", "new super mario bros 2"], { USA: "000400000007AE00", EUR: "000400000007AF00" }],
  [C, "Fire Emblem Awakening", ["fea", "fire emblem awakening"], { USA: "00040000000A0500" }],
  [C, "Kirby: Planet Robobot", ["kirby planet robobot", "planet robobot"], { USA: "0004000000183600" }],
  [G, "Super Mario Galaxy", ["smg", "super mario galaxy", "mario galaxy"], { USA: "RMGE01", EUR: "RMGP01", JPN: "RMGJ01" }],
  [G, "Super Mario Galaxy 2", ["smg2", "super mario galaxy 2", "mario galaxy 2"], { USA: "SB4E01", EUR: "SB4P01", JPN: "SB4J01" }],
  [G, "Mario Kart Wii", ["mkw", "mario kart wii"], { USA: "RMCE01", EUR: "RMCP01", JPN: "RMCJ01" }],
  [G, "Super Smash Bros. Brawl", ["ssbb", "brawl", "smash brawl", "super smash bros brawl"], { USA: "RSBE01", EUR: "RSBP01", JPN: "RSBJ01" }],
  [G, "New Super Mario Bros. Wii", ["nsmbw", "new super mario bros wii"], { USA: "SMNE01", EUR: "SMNP01", JPN: "SMNJ01" }],
  [G, "The Legend of Zelda: Twilight Princess (GameCube)", ["twilight princess gc", "tp gc"], { USA: "GZ2E01", EUR: "GZ2P01" }],
  [G, "The Legend of Zelda: The Wind Waker", ["wind waker", "tww"], { USA: "GZLE01", EUR: "GZLP01", JPN: "GZLJ01" }],
  [G, "Super Smash Bros. Melee", ["ssbm", "melee", "smash melee", "super smash bros melee"], { USA: "GALE01", EUR: "GALP01", JPN: "GALJ01" }],
  [G, "Super Mario Sunshine", ["sms", "super mario sunshine", "mario sunshine"], { USA: "GMSE01", EUR: "GMSP01", JPN: "GMSJ01" }],
  [G, "Mario Kart: Double Dash!!", ["mkdd", "double dash", "mario kart double dash"], { USA: "GM4E01", EUR: "GM4P01", JPN: "GM4J01" }],
  [G, "The Legend of Zelda: Skyward Sword (Wii)", ["skyward sword wii", "ss wii"], { USA: "SOUE01", EUR: "SOUP01", JPN: "SOUJ01" }],
  [G, "Donkey Kong Country Returns", ["dkcr", "donkey kong country returns"], { USA: "SF8E01", EUR: "SF8P01", JPN: "SF8J01" }],
  [G, "Kirby's Return to Dream Land", ["krtdl", "kirbys return to dream land", "kirbys adventure wii"], { USA: "SUKE01", EUR: "SUKP01", JPN: "SUKJ01" }],
  [G, "Paper Mario: The Thousand-Year Door", ["ttyd", "thousand year door", "paper mario ttyd"], { USA: "G8ME01", EUR: "G8MP01", JPN: "G8MJ01" }],
  [G, "Pikmin", ["pikmin", "pikmin 1"], { USA: "GPIE01", EUR: "GPIP01", JPN: "GPIJ01" }],
  [G, "Pikmin 2", ["pikmin 2"], { USA: "GPVE01", EUR: "GPVP01", JPN: "GPVJ01" }],
  [G, "Animal Crossing (GameCube)", ["animal crossing gc", "animal crossing gamecube"], { USA: "GAFE01" }],
  [G, "Metroid Prime", ["metroid prime", "mp1"], { USA: "GM8E01", EUR: "GM8P01", JPN: "GM8J01" }],
  [G, "Luigi's Mansion (GameCube)", ["luigis mansion", "luigis mansion gc"], { USA: "GLME01", EUR: "GLMP01", JPN: "GLMJ01" }],
  [G, "Wii Sports", ["wii sports"], { USA: "RSPE01", EUR: "RSPP01", JPN: "RSPJ01" }],
].map(([console, name, aliases, ids]) => ({ console, name, aliases, ids: typeof ids === "string" ? { ANY: ids } : ids }));

export const CONSOLES = Object.freeze(["Switch", "WiiU", "3DS", "GameCube_Wii"]);

const REGION_PATTERNS = [
  ["USA", /\b(usa|us|ntsc[- ]?u|u)\b/i],
  ["EUR", /\b(eur|europe|pal|e|eu)\b/i],
  ["JPN", /\b(jpn|japan|j|jp)\b/i],
];

export function normalizeGameName(name) {
  return String(name || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, " ")
    .replace(/\bv?\d+\.\d+(\.\d+)*\b/gi, " ")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/gi, " ")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function detectRegion(text) {
  const tags = [...String(text || "").matchAll(/\[([^\]]*)\]|\(([^)]*)\)/g)].map((m) => m[1] || m[2]).join(" ");
  for (const [region, pattern] of REGION_PATTERNS) if (pattern.test(tags)) return region;
  return null;
}

export function consoleForTitleId(id) {
  const value = String(id || "").toUpperCase();
  if (/^00050000[0-9A-F]{8}$/.test(value)) return "WiiU";
  if (/^00040000[0-9A-F]{8}$/.test(value)) return "3DS";
  if (/^01[0-9A-F]{14}$/.test(value)) return "Switch";
  if (/^[A-Z0-9]{4}[0-9A-Z]{2}$/.test(value)) return "GameCube_Wii";
  return null;
}

function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length];
}

function similarity(a, b) {
  if (a === b) return 1;
  const ta = new Set(a.split(" "));
  const tb = new Set(b.split(" "));
  const shared = [...ta].filter((token) => tb.has(token)).length;
  const jaccard = shared / new Set([...ta, ...tb]).size;
  const distance = 1 - editDistance(a, b) / Math.max(a.length, b.length, 1);
  return Math.max(jaccard, distance);
}

function pickId(entry, region) {
  if (entry.ids.ANY) return { id: entry.ids.ANY, region: region || null };
  if (region && entry.ids[region]) return { id: entry.ids[region], region };
  const [first] = Object.entries(entry.ids);
  return { id: first[1], region: first[0] };
}

/** Finds the best matching built-in title for a folder or game name. */
export function matchGameName(text, { consoleHint = null } = {}) {
  const normalized = normalizeGameName(text);
  if (!normalized) return null;
  const region = detectRegion(text);
  let best = null;
  for (const entry of GAME_TITLES) {
    if (consoleHint && entry.console !== consoleHint) continue;
    const candidates = [normalizeGameName(entry.name), ...entry.aliases];
    for (const candidate of candidates) {
      const score = similarity(normalized, candidate);
      if (!best || score > best.score) best = { entry, score };
    }
  }
  if (!best || best.score < 0.72) return null;
  const { id, region: chosenRegion } = pickId(best.entry, region);
  return {
    source: "dictionary", name: best.entry.name, console: best.entry.console, titleId: id,
    region: chosenRegion, confidence: Number(best.score.toFixed(2)),
  };
}

export function findTitleIdInText(text) {
  const value = String(text || "");
  const long = value.match(/\b(0005000[0-9a-f]{9}|0004000[0-9a-f]{9}|01[0-9a-f]{14})\b/i);
  if (long) return long[1].toUpperCase();
  const disc = value.match(/[[(]([RSGDW][A-Z0-9]{3}[0-9A-Z]{2})[\])]/);
  if (disc && consoleForTitleId(disc[1])) return disc[1];
  return null;
}

export function readWiiUMetaXml(text) {
  const id = String(text).match(/<title_id[^>]*>\s*([0-9a-f]{16})\s*<\/title_id>/i)?.[1];
  const name = String(text).match(/<longname_en[^>]*>([\s\S]*?)<\/longname_en>/i)?.[1]?.replace(/\s+/g, " ").trim();
  return id && /^00050000[0-9a-f]{8}$/i.test(id)
    ? { titleId: id.toUpperCase(), name: name || null }
    : null;
}

export function readSwitchNacp(bytes) {
  if (!bytes || bytes.length < 0x3040) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const id = view.getBigUint64(0x3038, true).toString(16).toUpperCase().padStart(16, "0");
  let name = null;
  for (let language = 0; language < 16 && !name; language += 1) {
    const raw = bytes.subarray(language * 0x300, language * 0x300 + 0x200);
    const end = raw.indexOf(0);
    const text = new TextDecoder().decode(raw.subarray(0, end < 0 ? raw.length : end)).trim();
    if (text) name = text;
  }
  return /^01[0-9A-F]{14}$/.test(id) ? { titleId: id, name } : null;
}

/**
 * Detects console and Game ID for an opened dump. `files` is a list of
 * { path, read?: async () => Uint8Array } using paths relative to the dump.
 */
export async function detectGameFromDump(folderName, files = []) {
  const byPath = new Map(files.map((file) => [String(file.path).replace(/\\/g, "/").toLowerCase(), file]));
  const find = (suffix) => [...byPath.entries()].find(([path]) => path === suffix || path.endsWith(`/${suffix}`))?.[1];
  const meta = find("meta/meta.xml");
  if (meta?.read) {
    const parsed = readWiiUMetaXml(new TextDecoder().decode(await meta.read()));
    if (parsed) return { source: "meta.xml", console: "WiiU", titleId: parsed.titleId, name: parsed.name || folderName, confidence: 1 };
  }
  const nacp = find("control.nacp");
  if (nacp?.read) {
    const parsed = readSwitchNacp(await nacp.read());
    if (parsed) return { source: "control.nacp", console: "Switch", titleId: parsed.titleId, name: parsed.name || folderName, confidence: 1 };
  }
  const inPath = findTitleIdInText(folderName) || files.map((file) => findTitleIdInText(file.path)).find(Boolean);
  if (inPath) {
    const known = GAME_TITLES.find((entry) => Object.values(entry.ids).includes(inPath));
    return { source: "path", console: consoleForTitleId(inPath), titleId: inPath, name: known?.name || folderName, confidence: 0.95 };
  }
  const paths = [...byPath.keys()];
  const consoleHint = paths.some((p) => p.includes("/romfs/") || p.startsWith("romfs/")) ? "Switch"
    : paths.some((p) => /(^|\/)(content|code|meta)\//.test(p)) ? "WiiU" : null;
  const matched = matchGameName(folderName, { consoleHint }) || matchGameName(folderName);
  if (matched) return matched;
  return {
    source: "folder", console: consoleHint, name: folderName,
    titleId: null, confidence: 0,
  };
}
