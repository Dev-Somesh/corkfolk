// Corkfolk story data. Both board.html and map.html load this one file.
//
// EVERYTHING HERE IS DEMO CONTENT: the people, quotes and places are made up
// to show the layout. Replace with real, consented stories before anyone outside sees it.
// Demo stock photos come from Pexels.
// Pexels hotlinks reliably from static pages, file:// previews, and Netlify deploys.

const PX = id =>
  `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&w=640&h=360&fit=crop`;

const SAMPLE = {
  // Investigations and research
  stringFinger:     PX(8369523),  // finger tracing red string on a corkboard
  stringMap:        PX(8369515),  // map with red threads and pinned photos
  evidenceBoard:    PX(8369512),  // corkboard of photos, maps and string
  magnifyMap:       PX(14436283), // magnifying glass and notebook on an old map
  magnifyPhoto:     PX(12859446), // magnifying glass over an old harbour postcard
  oldMap:           PX(7412095),  // magnifying glass on an old map
  magnifyIndex:     PX(4494642),  // magnifying glass over a book index
  // Events
  weddingDance:     PX(28588868), // bride dancing with guests
  weddingToast:     PX(6119578),  // toasts under string lights
  weddingParty:     PX(5005252),  // friends celebrating at night
  partyLights:      PX(15964967), // outdoor party under string lights
  // Teams and work
  mentorMeeting:    PX(3931447),  // older colleague leaning over a meeting table
  teamListening:    PX(8518623),  // colleagues listening in a meeting
  teamTable:        PX(5945809),  // diverse team around a table with coffee
  officeDesks:      PX(7792859),  // colleagues at office desks
  remoteSofa:       PX(4050290),  // working on a laptop by the sofa
  remoteDesk:       PX(6517081),  // working from a home office
  remoteSmile:      PX(3915870),  // smiling at a laptop at home
  // Families
  bakingGrandkids:  PX(8064882),  // grandmother baking with grandchildren
  grandmaKitchen:   PX(11368609), // girl and grandmother in the kitchen
  mixingBatter:     PX(8064897),  // grandmother and grandson mixing batter
  picnicPark:       PX(7669130),  // family picnic in a park
  picnicBasket:     PX(8914053),  // family picnic with a basket
  familyMeadow:     PX(19510840), // family hugging in a meadow
  picnicField:      PX(9207492),  // family picnic on a big field
  motherSon:        PX(4145352),  // mother and son together
  dadInPark:        PX(1128317),  // dad playing with his child in a park
  // Communities
  streetCleanup:    PX(6647007),  // volunteers cleaning a street
  treePlanting:     PX(5487075),  // volunteers planting trees on a hillside
  streetSweep:      PX(6647014),  // volunteers sweeping a street
  marketStall:      PX(16817337), // smiling woman at a market stall
  nightMarket:      PX(19738479), // young woman at a night market stall
  friendsCafe:      PX(1267694),  // friends chatting outside a cafe
  festivalCrowd:    PX(32072177), // crowd at an outdoor festival
  festivalFlags:    PX(2905996)   // colourful festival crowd with flags
};

// ── Board settings ────────────────────────────────────────────────────────────
// Everything a group might want to call differently lives here, so the Board and the
// Map never hard-code role words.
//
//   roles   who the stories come from. Each story's `role` must match one of the ids.
//           tone 0-3 picks the badge colour; icon shows on the Pin-a-story form.
//   pick a ready-made set from BOARD_TEMPLATES, or write your own list.
const BOARD_TEMPLATES = {
  showcase: {
    label: "Mixed demo",
    tagline: "stories from families, teams, events and investigations",
    storyNoun: "story",
    roles: [
      { id:"family",        label:"Family",        plural:"Families",       icon:"🏡", tone:3 },
      { id:"team",          label:"Team",          plural:"Teams",          icon:"💼", tone:1 },
      { id:"event",         label:"Event",         plural:"Events",         icon:"🎉", tone:2 },
      { id:"investigation", label:"Investigation", plural:"Investigations", icon:"🔍", tone:0 }
    ]
  },
  investigation: {
    label: "Investigation / Research",
    tagline: "every clue, pinned where it was found",
    storyNoun: "clue",
    roles: [
      { id:"researcher",  label:"Researcher",  plural:"Researchers",  icon:"🔍", tone:0 },
      { id:"source",      label:"Source",      plural:"Sources",      icon:"🗂️", tone:1 },
      { id:"contributor", label:"Contributor", plural:"Contributors", icon:"✍️", tone:2 }
    ]
  },
  community: {
    label: "Community / Club",
    tagline: "stories from the people who make our community",
    storyNoun: "story",
    roles: [
      { id:"member",    label:"Member",    plural:"Members",    icon:"🙂", tone:0 },
      { id:"volunteer", label:"Volunteer", plural:"Volunteers", icon:"🤝", tone:1 },
      { id:"neighbour", label:"Neighbour", plural:"Neighbours", icon:"🏡", tone:2 }
    ]
  },
  team: {
    label: "Team / Company",
    tagline: "moments from our team, wherever we work",
    storyNoun: "team story",
    roles: [
      { id:"colleague", label:"Colleague", plural:"Colleagues", icon:"💼", tone:0 },
      { id:"customer",  label:"Customer",  plural:"Customers",  icon:"⭐", tone:1 },
      { id:"partner",   label:"Partner",   plural:"Partners",   icon:"🤝", tone:2 }
    ]
  },
  family: {
    label: "Family / Friends",
    tagline: "our family's stories, pinned where they happened",
    storyNoun: "family story",
    roles: [
      { id:"elder",  label:"Elder",  plural:"Elders",  icon:"👵", tone:0 },
      { id:"parent", label:"Parent", plural:"Parents", icon:"🧑", tone:1 },
      { id:"kid",    label:"Kid",    plural:"Kids",    icon:"🧒", tone:2 }
    ]
  },
  event: {
    label: "Event / Festival",
    tagline: "memories from everyone who was there",
    storyNoun: "memory",
    roles: [
      { id:"guest",     label:"Guest",     plural:"Guests",     icon:"🎟️", tone:0 },
      { id:"speaker",   label:"Speaker",   plural:"Speakers",   icon:"🎤", tone:1 },
      { id:"organiser", label:"Organiser", plural:"Organisers", icon:"📋", tone:2 }
    ]
  }
};

// The demo board mixes families, teams, events and investigations to show the range.
// A real board would pick one template above, or its own roles.
const BOARD = {
  template: "showcase",
  ...BOARD_TEMPLATES.showcase,
  mapActiveLabel: "Has stories",
  mapInactiveLabel: "No stories yet"
};

// Role helpers shared by both pages.
function roleOf(id){ return BOARD.roles.find(r=>r.id===id) || BOARD.roles[0]; }
function safeRoleId(id){ return roleOf(id).id; }
function roleTone(id){ return "tone-" + (Number(roleOf(id).tone)||0) % 4; }

const PROGRAM = {
  "United States of America":{iso:"840",region:"Americas",
    stories:[
      {q:"The new hire rewrote our onboarding guide.",by:"Dana K., Engineering lead, Columbus",role:"team",
       img:SAMPLE.teamTable, cap:"The team around the table on a Friday",
       text:"She found every gap in her first two weeks, then fixed them.",
       full:"Our onboarding doc was eight years old and nobody read it. Our newest engineer kept a list of every question she had to ask in her first two weeks, then turned the list into a new guide. The next three hires were shipping code in their first week. Now every new person adds one thing they wish they'd known."},
      {q:"We traced Great-Grandma's ship to one line in a 1911 log.",by:"Marcus T., Boston",role:"investigation",
       img:SAMPLE.magnifyPhoto, cap:"Marcus's research desk, old harbour postcard under the glass",
       text:"Six months of archives, one handwritten entry.",
       full:"All we had was a family story about a ship called the Aurora and a photo of a harbour. My cousins and I split the archives between us and pinned every lead to a board in my garage. In March my aunt found one line in a 1911 passenger log: Greta, age 19, from Bergen. We all cried on a video call."},
      {q:"Grandpa taught all nine of us to fish at this lake.",by:"Ruth B., Duluth",role:"family",
       img:SAMPLE.picnicField, cap:"The whole family at the lake, summer reunion",
       text:"Every summer reunion ends at the same dock.",
       full:"Grandpa took each grandkid out on the dock the summer they turned six. He's ninety now and can't walk down to the water, so this year the nine of us carried his chair to the end of the dock. Our kids caught nothing. He said it was the best day of fishing he'd had in years."}
    ]},
  "Canada":{iso:"124",region:"Americas",
    stories:[
      {q:"Our block's tool library has lent out 300 tools.",by:"Amira K., Toronto",role:"event",
       img:SAMPLE.streetCleanup, cap:"Neighbours on the block's spring clean-up day",
       text:"Nobody on our street needs to own a ladder anymore.",
       full:"It started with a shared shed and a sign-up sheet taped to the door. Neighbours donated drills, ladders and a pressure washer nobody used more than twice a year. Three years later we've lent out more than 300 tools, and the spring clean-up day is the busiest party on the street."},
      {q:"Who built the bench by the lake? Forty neighbours helped find out.",by:"Claire D., Kingston",role:"investigation",
       img:SAMPLE.stringMap, cap:"Our map of clues about the lakeside bench",
       text:"A brass plate with two initials started the whole thing.",
       full:"The bench had a tiny plate: 'For M., who loved this view. R.' I posted a photo in the neighbourhood group and forty people joined the hunt. Someone checked old council minutes, someone else knew a retired carpenter. It turned out R. was a man who built it for his wife in 1987. His grandson came to see it last month."}
    ]},
  "Mexico":{iso:"484",region:"Americas",
    stories:[
      {q:"Abuela's mole recipe now lives on four phones.",by:"Sofía R., Guadalajara",role:"family",
       img:SAMPLE.grandmaKitchen, cap:"Sofía and her grandmother in the kitchen",
       text:"We filmed her cooking it so nobody has to guess the amounts again.",
       full:"Abuela never wrote the recipe down. Every year someone got it slightly wrong. Last Christmas I filmed her making it start to finish while she argued with my mother about the chillies. Now the video is on all four of our phones, with her jokes left in."},
      {q:"Our quinceañera had guests from five countries.",by:"Valeria G., Puebla",role:"event",
       img:SAMPLE.weddingToast, cap:"Toasts under the lights at the party",
       text:"My cousins flew in from Madrid, Chicago, Bogotá and Lima.",
       full:"Half my family lives abroad, so we planned the party a year ahead. My abuelo made a speech in three languages, badly, and everyone loved it. At midnight we pinned a map to the wall and every guest put a sticker on where they'd travelled from."}
    ]},
  "Brazil":{iso:"076",region:"Americas",
    stories:[
      {q:"Samba practice turned strangers into neighbours.",by:"Fernanda L., Rio de Janeiro",role:"event",
       img:SAMPLE.festivalCrowd, cap:"Carnival rehearsal night in the neighbourhood",
       text:"Tuesday rehearsals are open to anyone with two feet.",
       full:"When I moved here I didn't know anyone in the building. Then someone invited me to the bloco's Tuesday rehearsal. I can't dance, and nobody cared. Two years later I help sew costumes, and the people I see at rehearsal are the people who water my plants when I travel."},
      {q:"Three weeks hunting one bug. The clues went up on the wall.",by:"Beatriz S., QA lead, São Paulo",role:"investigation",
       img:SAMPLE.stringFinger, cap:"Red string connecting the bug reports",
       text:"Every report, log and hunch got a pin and a piece of string.",
       full:"Payments failed for one customer in a thousand, and nobody could reproduce it. So we did it the old way: printed every report, pinned them to the wall and connected them with string. On day nineteen the pattern jumped out. It only happened when a phone's clock was set to a different time zone. The whole team signed the wall."}
    ]},
  "India":{iso:"356",region:"Asia",
    stories:[
      {q:"Our Pune office rings a bell for every first commit.",by:"Priya N., Team lead, Pune",role:"team",
       img:SAMPLE.teamListening, cap:"The team during Monday planning",
       text:"It sounds silly. Everyone remembers their bell.",
       full:"When someone pushes their first piece of code to production, we ring an old brass bell from my grandmother's house. The whole floor stops and claps. New joiners tell us it's the moment they felt like they belonged. We've rung it 140 times."},
      {q:"Diwali at Nani's: all 23 of us, one small flat.",by:"Ananya, Delhi",role:"family",
       img:SAMPLE.bakingGrandkids, cap:"Making sweets with Nani before Diwali",
       text:"We sleep on the floor and nobody complains.",
       full:"Every Diwali the whole family squeezes into Nani's two-room flat. The cousins make sweets with her the day before, and she pretends not to see us eating half of them. This year my baby cousin lit her first diya. Nani cried, and then made us all do it again for the photo."},
      {q:"My sister's wedding: 600 guests, one dance floor.",by:"Ravi S., Jaipur",role:"event",
       img:SAMPLE.weddingDance, cap:"The dance floor at the sangeet",
       text:"Three days of food, music and relatives I'd never met.",
       full:"My sister's wedding was three days long. On the sangeet night, both families had a dance-off that went on until 2 a.m. My grandmother won. I've never seen 600 people that happy in one place."}
    ]},
  "Indonesia":{iso:"360",region:"Asia",
    stories:[
      {q:"Night market Thursdays keep our kampung close.",by:"Dewi A., Jakarta",role:"event",
       img:SAMPLE.nightMarket, cap:"A stall at the Thursday night market",
       text:"Everyone sells something, even if it's just their auntie's sambal.",
       full:"Our kampung started a small Thursday market in the alley so families could earn a little extra. Now it's where everyone catches up. The old men play chess at the end of the row, kids run between the stalls, and my neighbour's sambal sells out by eight."},
      {q:"We mapped every old shophouse on our street before they disappear.",by:"Rina P., Surabaya",role:"investigation",
       img:SAMPLE.magnifyMap, cap:"Our street map and notes, spread across the table",
       text:"Each building got a pin, a photo and an owner's story.",
       full:"Old shophouses on our street were being knocked down one by one. A few of us started photographing each one and asking the owners who built it. The map now has 62 pins and stories going back to the 1920s. The city heritage office asked for a copy."}
    ]},
  "Philippines":{iso:"608",region:"Asia",
    stories:[
      {q:"After the typhoon, the barangay fiesta came back.",by:"Elena V., Cebu",role:"event",
       img:SAMPLE.streetSweep, cap:"Neighbours clearing the street after the storm",
       text:"No one waited to be asked.",
       full:"The morning after the storm, people were out with brooms before the rain stopped. The basketball court became a kitchen, and families who still had roofs took in those who didn't. It took months to rebuild. When the fiesta came back the next summer, the whole street danced until morning. I've never felt prouder of where I live."}
    ]},
  "Saudi Arabia":{iso:"682",region:"Asia",
    stories:[
      {q:"Remote, but never alone.",by:"Noura H., Product designer, Riyadh",role:"team",
       img:SAMPLE.remoteSmile, cap:"Noura working from home",
       text:"Our team keeps a video call open while we work, sound off.",
       full:"I joined a fully remote team and worried I'd feel isolated. We keep an optional video room open during the day. Nobody talks much, but you can wave, ask a quick question, or just see people working too. It feels like sharing a desk across four countries."}
    ]},
  "Nepal":{iso:"524",region:"Asia",
    stories:[
      {q:"We planted 2,000 trees above the village.",by:"Karma T., Pokhara",role:"event",
       img:SAMPLE.treePlanting, cap:"Planting day on the hillside above the village",
       text:"The landslide scared us. The planting brought us together.",
       full:"After the landslide two monsoons ago, the youth club decided to plant the slope above the village. Every family sends one person on planting day. We've put in 2,000 saplings so far, and the older people tell us which trees their grandparents used to grow there."}
    ]},
  "Kenya":{iso:"404",region:"Africa",
    stories:[
      {q:"My first week, from three time zones away.",by:"Grace W., Software engineer, Nairobi",role:"team",
       img:SAMPLE.remoteDesk, cap:"Grace's home office in Nairobi",
       text:"My team in Berlin and Toronto made sure I never felt like the new face on a screen.",
       full:"I started a new job without meeting anyone in person. My manager scheduled a short call with someone different every day, and each person shared one thing about their city. By Friday I knew about a bakery in Berlin and a hockey team in Toronto, and they'd all heard about Nairobi's traffic."},
      {q:"Sunday lunch at Shosho's is not optional.",by:"Amani, Kisumu",role:"family",
       img:SAMPLE.picnicPark, cap:"Sunday lunch outside at Shosho's",
       text:"Twenty plates, one long table under the mango tree.",
       full:"Every Sunday my grandmother cooks for whoever turns up, and somehow there's always enough. Cousins come from town, neighbours drop in, and the kids eat first. She says the table is the only place the whole family sits still. I think she's right."},
      {q:"Our lost-dog map found Simba in nine hours.",by:"Faith O., Nakuru",role:"investigation",
       img:SAMPLE.oldMap, cap:"The map where neighbours pinned every sighting",
       text:"Every sighting got a pin. The pins made a line.",
       full:"Our dog slipped out during a storm. I shared a map and asked neighbours to drop a pin wherever they saw him. By evening the pins made a clear line towards the river. A boda boda rider found him under a market stall, muddy and very pleased with himself."}
    ]},
  "Uganda":{iso:"800",region:"Africa",
    stories:[
      {q:"Friday is savings day for the market women.",by:"Ruth N., Kampala",role:"event",
       img:SAMPLE.marketStall, cap:"Ruth at her stall in the market",
       text:"Twelve women, one tin box, and no bank fees.",
       full:"Every Friday, twelve of us put a little money into a shared box, and each week one woman takes the whole pot. My turn paid for a new stall roof. Another woman sent her son to college with hers. We trust each other because we see each other every day."},
      {q:"The village football final drew three thousand people.",by:"Samuel K., Jinja",role:"event",
       img:SAMPLE.festivalFlags, cap:"The crowd at the village football final",
       text:"Two villages, one trophy, and a brass band.",
       full:"The final between our village and the next one is the biggest day of the year. People climb trees to watch, and the brass band plays every time anyone scores. We lost on penalties. The party afterwards was still ours."}
    ]},
  "Tanzania":{iso:"834",region:"Africa",
    stories:[
      {q:"Bibi told the old stories every power cut.",by:"Neema J., Dodoma",role:"family",
       img:SAMPLE.familyMeadow, cap:"Neema's family together outside",
       text:"We used to wish for power cuts.",
       full:"When the lights went out, my grandmother would gather us on the mat and tell the stories her mother told her. Now she's gone, and my cousins and I are writing them all down before we forget. We're up to forty stories."},
      {q:"Our clinic team swaps shifts so everyone gets home for Eid.",by:"Hassan M., Nurse, Dar es Salaam",role:"team",
       img:SAMPLE.officeDesks, cap:"The nursing team between shifts",
       text:"We plan the holiday rota together, months ahead.",
       full:"Christian staff cover Eid, Muslim staff cover Christmas, and everyone covers New Year a little. Nobody tells us to do it. It started with two nurses years ago and now it's simply how our ward works."}
    ]},
  "Rwanda":{iso:"646",region:"Africa",
    stories:[
      {q:"Umuganda morning: the whole hill out with rakes.",by:"Claudine U., Kigali",role:"event",
       img:SAMPLE.streetCleanup, cap:"Community work morning on our street",
       text:"Once a month, the whole street cleans, fixes and then talks.",
       full:"On the last Saturday of the month, everyone on our hill comes out to fix the drains, cut the grass and repair whatever needs it. Afterwards we sit together and talk about what the neighbourhood needs. It's the morning I meet the people I'd otherwise just wave at."}
    ]},
  "Ghana":{iso:"288",region:"Africa",
    stories:[
      {q:"We closed our first export order on a phone.",by:"Kwame A., Founder, Accra",role:"team",
       img:SAMPLE.mentorMeeting, cap:"Kwame with his mentor going over the order",
       text:"Four of us, one shea butter recipe, and a buyer in Lisbon.",
       full:"My mentor told me to send samples to ten buyers and expect one reply. We got one, from a shop in Lisbon. We did the whole negotiation on WhatsApp voice notes. When the order came through, all four of us screamed so loudly the neighbours came to check."}
    ]},
  "Dem. Rep. Congo":{iso:"180",region:"Africa",
    stories:[
      {q:"My little sister learned to read with my old books.",by:"Amina, Bukavu",role:"family",
       img:SAMPLE.motherSon, cap:"Amina's family at home",
       text:"I kept every one of my old books for her.",
       full:"My mother kept all my old books in a sack under the bed. When my sister turned five, I started reading them with her every evening. Now she reads to our mother, who never had the chance to learn. It's my favourite part of the day."},
      {q:"Grandfather's letters led us to cousins we never knew.",by:"Patrick M., Goma",role:"investigation",
       img:SAMPLE.magnifyIndex, cap:"Going through Grandfather's letters",
       text:"A shoebox of letters, one return address in Belgium.",
       full:"After Grandfather died, we found a shoebox of letters he wrote in the 1960s. One envelope had a return address in Liège. We wrote to it, not expecting anything. A woman answered: she was his niece, and she had his letters too. We have a family video call every Sunday now."}
    ]},
  "Bhutan":{iso:"064",region:"Asia",
    stories:[
      {q:"Archery Sunday, and the whole valley came.",by:"Sonam D., Thimphu",role:"event",
       img:SAMPLE.festivalFlags, cap:"The crowd at the valley archery match",
       text:"Two villages, one rivalry, a lot of singing.",
       full:"Our village challenges the next valley to archery every year. The teams sing to tease each other between shots, and the grandmothers cook for everyone. We lost again this year, but the singing was ours."}
    ]},
  "United Kingdom":{iso:"826",region:"Europe",
    stories:[
      {q:"Our tea rota has outlasted three reorganisations.",by:"Hannah C., Office manager, Manchester",role:"team",
       img:SAMPLE.teamTable, cap:"The team on a tea break",
       text:"Managers come and go. The rota stays.",
       full:"Ten years ago someone pinned a tea rota to the kitchen wall. We've had three reorganisations, two office moves and a pandemic since then. The rota survived all of them. New starters get added in pen on their first day, and that's when they know they're staying."}
    ]},
  "Australia":{iso:"036",region:"Oceania",
    stories:[
      {q:"Christmas on the beach, cricket after lunch.",by:"Liam P., Darwin",role:"family",
       img:SAMPLE.dadInPark, cap:"Liam playing cricket with his daughter",
       text:"Grandad still insists on bowling first.",
       full:"Our family Christmas is a picnic by the water, then cricket until someone loses the ball. Grandad bowls the first over every year, even though he's 82. My daughter took her first catch this year and hasn't stopped talking about it."},
      {q:"Our reunion party drew 112 Murphys.",by:"Sarah M., Brisbane",role:"event",
       img:SAMPLE.partyLights, cap:"The reunion party under the string lights",
       text:"We printed name tags with family-tree colours.",
       full:"We hadn't all been together since 1998. My mum spent a year tracking everyone down. We gave out name tags coloured by which great-grandparent you came from, and a giant family tree covered one wall. The youngest was three weeks old. The oldest was 96."}
    ]}
};
const CITIES = [
  { name:"Honolulu", coords:[-157.86,21.31], key:"__Honolulu" },
  { name:"Singapore", coords:[103.82,1.35], key:"__Singapore" },
  { name:"New York", coords:[-74.01,40.71], key:"__NewYork" },
  { name:"London", coords:[-0.12,51.51], key:"__London" },
  { name:"Nairobi", coords:[36.82,-1.29], key:"__Nairobi" },
  { name:"Mumbai", coords:[72.88,19.08], key:"__Mumbai" }
];
PROGRAM["__Honolulu"]={label:"Honolulu, Hawaiʻi",region:"Americas",
  stories:[
    {q:"Three generations paddled out for Tutu's birthday.",by:"Kai L., Oʻahu",role:"family",
     img:SAMPLE.picnicBasket, cap:"Kai's family on the beach after the paddle",
     text:"She turned 80 and wanted to be on the water, not at a restaurant.",
     full:"Tutu asked for one thing for her 80th: everyone in the water together. So eleven of us, from her to my two-year-old, paddled out at sunrise and made a circle. She told us how she met Grandpa on that same beach. Then we went home and ate everything."}
  ]};
PROGRAM["__Singapore"]={label:"Singapore",region:"Asia",
  stories:[
    {q:"Lunch at the hawker centre is our real stand-up.",by:"Mei Lin T., Singapore",role:"team",
     img:SAMPLE.friendsCafe, cap:"The team catching up over lunch",
     text:"More gets decided over chicken rice than in any meeting.",
     full:"We have a formal meeting every Monday, but the real planning happens at lunch. Someone sketches on a napkin, someone else disagrees, and by the time the coffee arrives we've solved it. Our new manager joined us on day one and never missed one since."}
  ]};
PROGRAM["__NewYork"]={label:"New York City, USA",region:"Americas",
  stories:[
    {q:"The laundromat book swap has 400 regulars.",by:"Jordan P., Brooklyn",role:"event",
     img:SAMPLE.friendsCafe, cap:"Neighbours chatting at the book swap",
     text:"Bring a book, take a book, stay for the dryer.",
     full:"It started with one shelf of my old paperbacks next to the dryers. People added their own, then a sign-up sheet appeared, then a monthly reading night. The laundromat owner now stays open late for it. I've met more neighbours there than in ten years on the block."},
    {q:"Our team traced every coffee bean back to the farm.",by:"Danielle R., Supply chain analyst, Brooklyn",role:"investigation",
       img:SAMPLE.evidenceBoard, cap:"Our wall of supplier photos and shipping notes",
       text:"One wall, eleven farms, a lot of string.",
       full:"Customers kept asking where our coffee really came from, and honestly we weren't sure past the importer. So we pinned every invoice, photo and shipping note to a wall and worked backwards. It took two months and a lot of emails, but every bag now has the name of the farm on it."}
  ]};
PROGRAM["__London"]={label:"London, United Kingdom",region:"Europe",
  stories:[
    {q:"Our choir sings in nine languages.",by:"Oliver W., Southwark",role:"event",
     img:SAMPLE.festivalCrowd, cap:"The choir's summer concert in the park",
     text:"Nobody auditions. Everybody sings.",
     full:"Our community choir started in a church hall with eight people. Now we're sixty, from fourteen countries, and everyone teaches the group one song from home. Our summer concert in the park ended with the whole audience singing along in Yoruba."}
  ]};
PROGRAM["__Nairobi"]={label:"Nairobi, Kenya",region:"Africa",
  stories:[
    {q:"The office's first family day had a bouncy castle.",by:"Wanjiru K., People lead, Nairobi",role:"event",
       img:SAMPLE.weddingParty, cap:"Families celebrating at our office family day",
       text:"Kids took over the meeting rooms. Nobody minded.",
       full:"We opened the office to families for one Saturday. The kids got the meeting rooms, the parents got the rooftop, and the CEO ran the bouncy castle queue. Two years later it's the event everyone asks about first."}
  ]};
PROGRAM["__Mumbai"]={label:"Mumbai, India",region:"Asia",
  stories:[
    {q:"Dadi's chai, every evening at six.",by:"Isha, Mumbai",role:"family",
     img:SAMPLE.mixingBatter, cap:"Isha helping Dadi in the kitchen",
     text:"Whoever is home sits down. No phones.",
     full:"At six o'clock my grandmother makes chai for whoever is home. Phones go in the basket and everyone sits on the floor around the low table. My dad says it's the only time he hears about our day. Even my teenage brother never misses it."},
    {q:"The 8:12 local is where our team really meets.",by:"Rohan D., Analyst, Mumbai",role:"team",
     img:SAMPLE.teamListening, cap:"The team meeting up after the commute",
     text:"Four of us, same train, same compartment, every day.",
     full:"Four of us from the office take the same train every morning. We've planned launches, settled arguments and celebrated two engagements in that compartment. When one of us moved to Pune, we sent her a photo of her empty spot every day for a week."}
  ]};

// Placeholder image generator (offline-safe). Set story.img to a real URL/path to use photos.
// Stories with story.video still default to YouTube thumbnails unless story.img is set.
function ph(label,seed){
  const pals=[["#82C79A","#3f8a5b"],["#6ea8e0","#2f5f9e"],["#e0b56e","#a5772f"],["#c98fbf","#8a3f7d"],["#8fc9c5","#3f8a84"]];
  const c=pals[Math.abs(seed)%pals.length];
  const svg=`<svg xmlns='http://www.w3.org/2000/svg' width='640' height='360'>
    <defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='${c[0]}'/><stop offset='1' stop-color='${c[1]}'/></linearGradient></defs>
    <rect width='640' height='360' fill='url(#g)'/>
    <circle cx='520' cy='70' r='120' fill='rgba(255,255,255,0.12)'/><circle cx='90' cy='300' r='90' fill='rgba(255,255,255,0.10)'/>
    <text x='32' y='326' font-family='sans-serif' font-size='24' font-weight='700' fill='rgba(255,255,255,0.92)'>${label}</text>
    <text x='32' y='298' font-family='sans-serif' font-size='12' fill='rgba(255,255,255,0.7)'>PROGRAM PHOTO · replace via story.img</text></svg>`;
  return "data:image/svg+xml;utf8,"+encodeURIComponent(svg);
}
// Extracts an 11-char YouTube video ID from any watch/share/embed URL shape.
function ytIdFromUrl(url){
  if(!url) return null;
  const m=String(url).match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([\w-]{11})/);
  return m?m[1]:null;
}
Object.keys(PROGRAM).forEach(k=>{ (PROGRAM[k].stories||[]).forEach((s,i)=>{
  if(!s.role) s.role = BOARD.roles[i % BOARD.roles.length].id;
  if(!s.text) s.text = s.q;
  if(!s.img){
    const yt=ytIdFromUrl(s.video);
    s.img = yt ? `https://img.youtube.com/vi/${yt}/hqdefault.jpg` : ph((PROGRAM[k].label||k)+" · "+(i+1), k.length+i);
  }
  if(!s.cap)  s.cap  = roleOf(s.role).label+" in "+(PROGRAM[k].label||k);
  if(!s.full) s.full = s.text + (s.text.length > 80
    ? " This is placeholder copy for team review. Replace with the real full story, photo, and attribution before launch."
    : " " + s.text + " This is placeholder copy for team review. Replace with the real full story before launch.");
}); });
// Shared card shapes: the Board and the Map use the same shape/tape per story
const STORY_SHAPES = [
  "shape-sticky","shape-polaroid","shape-torn","shape-ticket","shape-postcard","shape-tag",
  "shape-rounded","shape-notebook","shape-circle","shape-arch"
];
const STORY_META = {};
let _storyCatalogIdx = 0;
Object.keys(PROGRAM).forEach(k=>{
  (PROGRAM[k].stories||[]).forEach((s, si)=>{
    STORY_META[k + "\0" + si] = {
      globalIdx: _storyCatalogIdx,
      shape: STORY_SHAPES[_storyCatalogIdx % STORY_SHAPES.length],
      tape: "t" + (_storyCatalogIdx % 4)
    };
    _storyCatalogIdx++;
  });
});
function getStoryMeta(countryKey, storyIdx){
  return STORY_META[countryKey + "\0" + storyIdx] || { globalIdx:0, shape:"shape-notebook", tape:"t0" };
}
// id -> program key
const isoToKey={}; Object.keys(PROGRAM).forEach(k=>{ if(PROGRAM[k].iso) isoToKey[PROGRAM[k].iso]=k; });
