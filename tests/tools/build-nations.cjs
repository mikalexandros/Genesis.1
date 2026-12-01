/**
 * Generates src/sim/data/nations.ts — the compact catalog of Earth's territories.
 *
 *   node tests/tools/build-nations.cjs
 *
 * Geometry-derived columns (land area, land neighbours) are computed from the Natural Earth
 * TopoJSON in public/assets/world; everything else comes from the hand-written table below.
 * Those figures (population, GDP, military spending, government, endowments) are APPROXIMATIONS
 * from general knowledge of the mid-2020s, rounded, and only their proportions matter: the
 * simulation rescales them to the totals of its own global model.
 *
 * Row: ISO3 | numeric id ('' when Natural Earth has none) | name | Natural Earth feature name | owner ISO3 ('' = sovereign)
 *      | capital | lat | lon | region | population (millions) | GDP (billion $) | military % of GDP | government
 *      | energy minerals arable water terrain (0-9 each)
 * Government: D democracy, H hybrid, A authoritarian, C one-party, M monarchy, J military, T theocracy, X transitional.
 */
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..', '..');

const TABLE = `
USA|840|United States|United States of America||Washington|38.9|-77.0|NAM|342|29200|3.4|D|87874
CAN|124|Canada|Canada||Ottawa|45.4|-75.7|NAM|41|2250|1.4|D|88695
GRL|304|Greenland|Greenland|DNK|Nuuk|64.2|-51.7|NAM|0.056|3.3|0|D|24099
MEX|484|Mexico|Mexico||Mexico City|19.4|-99.1|MES|131|1850|0.7|D|66546
GTM|320|Guatemala|Guatemala||Guatemala City|14.6|-90.5|MES|18.4|113|0.5|H|22566
BLZ|084|Belize|Belize||Belmopan|17.3|-88.8|MES|0.42|3.3|1.0|D|11374
HND|340|Honduras|Honduras||Tegucigalpa|14.1|-87.2|MES|10.8|37|1.5|H|12466
SLV|222|El Salvador|El Salvador||San Salvador|13.7|-89.2|MES|6.4|36|1.2|H|11445
NIC|558|Nicaragua|Nicaragua||Managua|12.1|-86.3|MES|7.0|19|0.6|A|12475
CRI|188|Costa Rica|Costa Rica||San José|9.9|-84.1|MES|5.2|95|0.1|D|21486
PAN|591|Panama|Panama||Panama City|9.0|-79.5|MES|4.5|87|0.1|D|13385
CUB|192|Cuba|Cuba||Havana|23.1|-82.4|MES|11.0|60|2.9|C|24543
HTI|332|Haiti|Haiti||Port-au-Prince|18.5|-72.3|MES|11.8|25|0.1|X|01336
DOM|214|Dominican Republic|Dominican Rep.||Santo Domingo|18.5|-69.9|MES|11.4|127|0.7|D|13445
JAM|388|Jamaica|Jamaica||Kingston|18.0|-76.8|MES|2.8|20|1.2|D|03355
BHS|044|Bahamas|Bahamas||Nassau|25.1|-77.3|MES|0.4|14.5|0.8|D|00121
PRI|630|Puerto Rico|Puerto Rico|USA|San Juan|18.5|-66.1|MES|3.2|120|0|D|01344
TTO|780|Trinidad and Tobago|Trinidad and Tobago||Port of Spain|10.7|-61.5|MES|1.5|27|0.8|D|61243
BRB|052|Barbados|Barbados||Bridgetown|13.1|-59.6|MES|0.28|6.5|0.8|D|00321
COL|170|Colombia|Colombia||Bogotá|4.7|-74.1|AND|52.7|420|3.0|D|55597
VEN|862|Venezuela|Venezuela||Caracas|10.5|-66.9|AND|28.5|105|0.6|A|95485
ECU|218|Ecuador|Ecuador||Quito|-0.2|-78.5|AND|18.1|122|2.2|D|53487
PER|604|Peru|Peru||Lima|-12.0|-77.0|AND|34.2|290|1.1|D|48488
BOL|068|Bolivia|Bolivia||La Paz|-16.5|-68.1|AND|12.4|48|1.3|H|57378
CHL|152|Chile|Chile||Santiago|-33.4|-70.7|AND|19.8|335|1.6|D|29368
BRA|076|Brazil|Brazil||Brasília|-15.8|-47.9|AMZ|212|2200|1.0|D|68894
GUY|328|Guyana|Guyana||Georgetown|6.8|-58.2|AMZ|0.83|25|0.6|D|85294
SUR|740|Suriname|Suriname||Paramaribo|5.9|-55.2|AMZ|0.63|4.5|1.0|D|45194
PRY|600|Paraguay|Paraguay||Asunción|-25.3|-57.6|AMZ|6.9|45|0.9|D|31672
URY|858|Uruguay|Uruguay||Montevideo|-34.9|-56.2|AMZ|3.4|81|1.9|D|11761
ARG|032|Argentina|Argentina||Buenos Aires|-34.6|-58.4|AMZ|46|640|0.5|D|66964
FLK|238|Falkland Islands|Falkland Is.|GBR|Stanley|-51.7|-57.9|AMZ|0.0035|0.2|0|D|20243
GBR|826|United Kingdom|United Kingdom||London|51.5|-0.1|WEU|69|3650|2.3|D|43553
IRL|372|Ireland|Ireland||Dublin|53.3|-6.3|WEU|5.3|580|0.2|D|12562
FRA|250|France|France||Paris|48.9|2.3|WEU|68.5|3200|2.1|D|23864
ESP|724|Spain|Spain||Madrid|40.4|-3.7|WEU|48.8|1730|1.3|D|23635
PRT|620|Portugal|Portugal||Lisbon|38.7|-9.1|WEU|10.5|310|1.5|D|12444
BEL|056|Belgium|Belgium||Brussels|50.8|4.4|WEU|11.8|665|1.3|D|11441
NLD|528|Netherlands|Netherlands||Amsterdam|52.4|4.9|WEU|18.0|1230|1.9|D|31550
LUX|442|Luxembourg|Luxembourg||Luxembourg|49.6|6.1|WEU|0.67|93|1.0|D|01343
DEU|276|Germany|Germany||Berlin|52.5|13.4|WEU|84|4750|2.0|D|33753
CHE|756|Switzerland|Switzerland||Bern|46.9|7.4|WEU|9.0|940|0.7|D|21379
AUT|040|Austria|Austria||Vienna|48.2|16.4|WEU|9.2|535|1.0|D|22478
ITA|380|Italy|Italy||Rome|41.9|12.5|WEU|58.9|2380|1.5|D|22656
MLT|470|Malta|Malta||Valletta|35.9|14.5|WEU|0.55|24|0.5|D|00202
NOR|578|Norway|Norway||Oslo|59.9|10.8|NEU|5.6|505|2.2|D|94298
SWE|752|Sweden|Sweden||Stockholm|59.3|18.1|NEU|10.6|610|2.2|D|36384
FIN|246|Finland|Finland||Helsinki|60.2|24.9|NEU|5.6|305|2.4|D|24393
DNK|208|Denmark|Denmark||Copenhagen|55.7|12.6|NEU|6.0|430|2.4|D|31740
ISL|352|Iceland|Iceland||Reykjavík|64.1|-21.9|NEU|0.39|33|0.1|D|61197
EST|233|Estonia|Estonia||Tallinn|59.4|24.8|NEU|1.37|43|3.4|D|21461
LVA|428|Latvia|Latvia||Riga|56.9|24.1|NEU|1.87|45|3.2|D|11561
LTU|440|Lithuania|Lithuania||Vilnius|54.7|25.3|NEU|2.88|85|3.1|D|11651
POL|616|Poland|Poland||Warsaw|52.2|21.0|EEU|36.6|915|4.2|D|44742
CZE|203|Czechia|Czechia||Prague|50.1|14.4|EEU|10.9|345|2.0|D|32644
SVK|703|Slovakia|Slovakia||Bratislava|48.1|17.1|EEU|5.4|142|2.0|D|12556
HUN|348|Hungary|Hungary||Budapest|47.5|19.0|EEU|9.6|225|2.1|H|22842
ROU|642|Romania|Romania||Bucharest|44.4|26.1|EEU|19.0|385|2.3|D|43755
BGR|100|Bulgaria|Bulgaria||Sofia|42.7|23.3|EEU|6.4|113|2.2|D|23645
MDA|498|Moldova|Moldova||Chișinău|47.0|28.9|EEU|2.4|18|0.6|D|01832
UKR|804|Ukraine|Ukraine||Kyiv|50.5|30.5|EEU|37|190|30|H|57952
BLR|112|Belarus|Belarus||Minsk|53.9|27.6|EEU|9.1|73|2.0|A|13661
RUS|643|Russia|Russia||Moscow|55.8|37.6|EEU|144|2170|7.0|A|99794
GRC|300|Greece|Greece||Athens|38.0|23.7|BAL|10.3|260|3.1|D|13447
ALB|008|Albania|Albania||Tirana|41.3|19.8|BAL|2.7|27|2.0|D|23467
MKD|807|North Macedonia|Macedonia||Skopje|42.0|21.4|BAL|1.8|17|2.2|D|12447
SRB|688|Serbia|Serbia||Belgrade|44.8|20.5|BAL|6.6|90|2.6|H|34655
MNE|499|Montenegro|Montenegro||Podgorica|42.4|19.3|BAL|0.62|8|2.0|D|12278
XKX||Kosovo|Kosovo||Pristina|42.7|21.2|BAL|1.6|11|1.5|D|33436
BIH|070|Bosnia and Herzegovina|Bosnia and Herz.||Sarajevo|43.9|18.4|BAL|3.2|29|0.8|H|33477
HRV|191|Croatia|Croatia||Zagreb|45.8|16.0|BAL|3.9|93|1.8|D|11475
SVN|705|Slovenia|Slovenia||Ljubljana|46.1|14.5|BAL|2.1|73|1.3|D|11377
CYP|196|Cyprus|Cyprus||Nicosia|35.2|33.4|BAL|0.95|35|1.8|D|12314
XNC||Northern Cyprus|N. Cyprus|CYP|North Nicosia|35.2|33.4|BAL|0.38|4|0|H|01314
TUR|792|Türkiye|Turkey||Ankara|39.9|32.9|ANA|86|1340|2.1|H|25747
GEO|268|Georgia|Georgia||Tbilisi|41.7|44.8|ANA|3.7|34|1.9|H|13478
ARM|051|Armenia|Armenia||Yerevan|40.2|44.5|ANA|3.0|26|5.5|D|13338
AZE|031|Azerbaijan|Azerbaijan||Baku|40.4|49.9|ANA|10.2|75|5.0|A|82435
SYR|760|Syria|Syria||Damascus|33.5|36.3|LEV|24|20|4.0|X|32523
LBN|422|Lebanon|Lebanon||Beirut|33.9|35.5|LEV|5.8|22|3.0|H|00336
ISR|376|Israel|Israel||Jerusalem|31.8|35.2|LEV|9.9|540|8.0|D|22313
PSE|275|Palestine|Palestine||Ramallah|31.9|35.2|LEV|5.5|14|0.2|X|00213
JOR|400|Jordan|Jordan||Amman|31.9|35.9|LEV|11.4|53|4.8|M|03104
IRQ|368|Iraq|Iraq||Baghdad|33.3|44.4|LEV|46|265|2.4|H|92432
KWT|414|Kuwait|Kuwait||Kuwait City|29.4|48.0|LEV|4.9|160|4.8|M|90000
SAU|682|Saudi Arabia|Saudi Arabia||Riyadh|24.7|46.7|ARB|34|1090|7.3|M|94103
YEM|887|Yemen|Yemen||Sanaa|15.4|44.2|ARB|40|19|3.0|X|31206
OMN|512|Oman|Oman||Muscat|23.6|58.4|ARB|5.3|107|5.6|M|73105
ARE|784|United Arab Emirates|United Arab Emirates||Abu Dhabi|24.5|54.4|ARB|10.9|540|4.3|M|90001
QAT|634|Qatar|Qatar||Doha|25.3|51.5|ARB|3.0|220|4.5|M|90000
BHR|048|Bahrain|Bahrain||Manama|26.2|50.6|ARB|1.5|47|3.2|M|50000
IRN|364|Iran|Iran||Tehran|35.7|51.4|IRN|91|400|2.0|T|96427
AFG|004|Afghanistan|Afghanistan||Kabul|34.5|69.2|IRN|43|17|1.5|T|16339
TKM|795|Turkmenistan|Turkmenistan||Ashgabat|38.0|58.4|IRN|7.4|82|2.0|A|81212
KAZ|398|Kazakhstan|Kazakhstan||Astana|51.2|71.4|CAS|20.3|290|0.5|A|89732
UZB|860|Uzbekistan|Uzbekistan||Tashkent|41.3|69.2|CAS|37|115|2.8|A|56423
KGZ|417|Kyrgyzstan|Kyrgyzstan||Bishkek|42.9|74.6|CAS|7.2|17|1.5|H|14369
TJK|762|Tajikistan|Tajikistan||Dushanbe|38.6|68.8|CAS|10.6|14|1.0|A|13279
MNG|496|Mongolia|Mongolia||Ulaanbaatar|47.9|106.9|CAS|3.5|23|0.6|D|48225
EGY|818|Egypt|Egypt||Cairo|30.0|31.2|NIL|116|380|1.0|A|53311
SDN|729|Sudan|Sudan||Khartoum|15.6|32.5|NIL|50|30|2.0|J|34521
SSD|728|South Sudan|S. Sudan||Juba|4.9|31.6|NIL|11.9|5|4.0|X|52451
MAR|504|Morocco|Morocco||Rabat|34.0|-6.8|MAG|38|155|3.5|M|17426
ESH|732|Western Sahara|W. Sahara|MAR|Laayoune|27.2|-13.2|MAG|0.6|1|0|M|05001
DZA|012|Algeria|Algeria||Algiers|36.8|3.1|MAG|46.8|265|8.0|A|84214
TUN|788|Tunisia|Tunisia||Tunis|36.8|10.2|MAG|12.3|53|2.5|H|23413
LBY|434|Libya|Libya||Tripoli|32.9|13.2|MAG|7.4|48|4.0|X|92101
MRT|478|Mauritania|Mauritania||Nouakchott|18.1|-16.0|MAG|5.2|11|2.3|H|26111
SEN|686|Senegal|Senegal||Dakar|14.7|-17.4|WAF|18.5|33|1.6|D|33431
GMB|270|Gambia|Gambia||Banjul|13.5|-16.6|WAF|2.8|2.5|0.7|D|00440
GNB|624|Guinea-Bissau|Guinea-Bissau||Bissau|11.9|-15.6|WAF|2.2|2.1|1.5|X|01360
GIN|324|Guinea|Guinea||Conakry|9.5|-13.7|WAF|14.8|25|2.0|J|19484
SLE|694|Sierra Leone|Sierra Leone||Freetown|8.5|-13.2|WAF|8.6|7|0.6|D|06483
LBR|430|Liberia|Liberia||Monrovia|6.3|-10.8|WAF|5.6|4.8|0.8|D|05392
CIV|384|Côte d'Ivoire|Côte d'Ivoire||Yamoussoukro|6.8|-5.3|WAF|32|87|0.9|H|34761
GHA|288|Ghana|Ghana||Accra|5.6|-0.2|WAF|34.4|82|0.4|D|36651
TGO|768|Togo|Togo||Lomé|6.1|1.2|WAF|9.5|10|2.0|A|03642
BEN|204|Benin|Benin||Porto-Novo|6.5|2.6|WAF|14.5|21|0.7|H|01641
NGA|566|Nigeria|Nigeria||Abuja|9.1|7.5|WAF|232|200|0.6|H|84742
MLI|466|Mali|Mali||Bamako|12.6|-8.0|WAF|24.5|22|4.0|J|05321
BFA|854|Burkina Faso|Burkina Faso||Ouagadougou|12.4|-1.5|WAF|23.5|22|4.0|J|05511
NER|562|Niger|Niger||Niamey|13.5|2.1|WAF|27|19|2.0|J|35211
CPV|132|Cabo Verde|Cabo Verde||Praia|14.9|-23.5|WAF|0.52|2.7|0.5|D|00115
TCD|148|Chad|Chad||N'Djamena|12.1|15.0|CAF|20|19|2.9|J|42322
CMR|120|Cameroon|Cameroon||Yaoundé|3.9|11.5|CAF|29|53|1.0|A|34684
CAF|140|Central African Republic|Central African Rep.||Bangui|4.4|18.6|CAF|5.3|2.8|1.8|X|05382
GNQ|226|Equatorial Guinea|Eq. Guinea||Malabo|3.8|8.8|CAF|1.8|13|1.2|A|71284
GAB|266|Gabon|Gabon||Libreville|0.4|9.5|CAF|2.5|21|1.5|J|66293
COG|178|Republic of the Congo|Congo||Brazzaville|-4.3|15.3|CAF|6.3|15|1.8|A|63293
COD|180|DR Congo|Dem. Rep. Congo||Kinshasa|-4.3|15.3|CAF|109|72|1.2|H|39594
AGO|024|Angola|Angola||Luanda|-8.8|13.2|CAF|37.9|100|1.3|A|86464
ETH|231|Ethiopia|Ethiopia||Addis Ababa|9.0|38.7|EAF|132|110|1.0|A|23558
ERI|232|Eritrea|Eritrea||Asmara|15.3|38.9|EAF|3.5|2.4|8.0|A|04216
DJI|262|Djibouti|Djibouti||Djibouti|11.6|43.1|EAF|1.2|4.3|3.5|A|00003
SOM|706|Somalia|Somalia||Mogadishu|2.0|45.3|EAF|15|10|6.0|X|12212
XSL||Somaliland|Somaliland|SOM|Hargeisa|9.6|44.1|EAF|4|3|0|H|01213
KEN|404|Kenya|Kenya||Nairobi|-1.3|36.8|EAF|56|125|1.0|H|22535
UGA|800|Uganda|Uganda||Kampala|0.3|32.6|EAF|50|56|1.8|A|33764
RWA|646|Rwanda|Rwanda||Kigali|-1.9|30.1|EAF|14.3|14|1.3|A|13758
BDI|108|Burundi|Burundi||Gitega|-3.4|29.9|EAF|14|3.1|3.0|A|03757
TZA|834|Tanzania|Tanzania||Dodoma|-6.2|35.7|EAF|69|80|1.1|H|45554
COM|174|Comoros|Comoros||Moroni|-11.7|43.3|EAF|0.87|1.4|0.5|H|00435
ZAF|710|South Africa|South Africa||Pretoria|-25.7|28.2|SAF|64|400|0.7|D|59525
NAM|516|Namibia|Namibia||Windhoek|-22.6|17.1|SAF|3.0|13|3.0|D|27114
BWA|072|Botswana|Botswana||Gaborone|-24.7|25.9|SAF|2.5|20|2.8|D|38111
ZWE|716|Zimbabwe|Zimbabwe||Harare|-17.8|31.0|SAF|16.6|35|0.5|A|37424
ZMB|894|Zambia|Zambia||Lusaka|-15.4|28.3|SAF|21|26|1.3|D|28463
MWI|454|Malawi|Malawi||Lilongwe|-14.0|33.8|SAF|21.6|11|0.7|D|02655
MOZ|508|Mozambique|Mozambique||Maputo|-25.9|32.6|SAF|34.6|22|1.2|H|65462
LSO|426|Lesotho|Lesotho||Maseru|-29.3|27.5|SAF|2.3|2.3|1.5|D|02259
SWZ|748|Eswatini|eSwatini||Mbabane|-26.3|31.1|SAF|1.2|5|1.6|M|12346
MDG|450|Madagascar|Madagascar||Antananarivo|-18.9|47.5|SAF|32|17|0.7|H|16375
MUS|480|Mauritius|Mauritius||Port Louis|-20.2|57.5|SAF|1.26|15|0.2|D|00433
PAK|586|Pakistan|Pakistan||Islamabad|33.7|73.1|IND|251|375|2.7|H|34636
IND|356|India|India||New Delhi|28.6|77.2|IND|1450|3950|2.3|D|57954
NPL|524|Nepal|Nepal||Kathmandu|27.7|85.3|IND|29.7|43|1.0|D|11489
BTN|064|Bhutan|Bhutan||Thimphu|27.5|89.6|IND|0.79|3.1|1.0|M|31199
BGD|050|Bangladesh|Bangladesh||Dhaka|23.8|90.4|IND|174|450|0.9|H|31880
LKA|144|Sri Lanka|Sri Lanka||Colombo|6.9|79.9|IND|22|99|1.6|D|02563
MDV|462|Maldives|Maldives||Malé|4.2|73.5|IND|0.53|7|0.5|H|00020
CHN|156|China|China||Beijing|39.9|116.4|CHN|1410|18800|1.7|C|79855
HKG|344|Hong Kong|Hong Kong|CHN|Hong Kong|22.3|114.2|CHN|7.5|410|0|H|00014
MAC|446|Macao|Macao|CHN|Macao|22.2|113.5|CHN|0.7|50|0|H|00011
TWN|158|Taiwan|Taiwan||Taipei|25.0|121.6|CHN|23.4|790|2.5|D|01357
PRK|408|North Korea|North Korea||Pyongyang|39.0|125.8|KOR|26.5|28|24|C|46357
KOR|410|South Korea|South Korea||Seoul|37.6|127.0|KOR|51.7|1870|2.6|D|12356
JPN|392|Japan|Japan||Tokyo|35.7|139.7|KOR|123.8|4100|1.4|D|11367
MMR|104|Myanmar|Myanmar||Naypyidaw|19.8|96.1|SEA|54.5|65|3.8|J|46685
THA|764|Thailand|Thailand||Bangkok|13.8|100.5|SEA|71.7|530|1.2|H|33763
LAO|418|Laos|Laos||Vientiane|18.0|102.6|SEA|7.8|16|0.5|C|35397
KHM|116|Cambodia|Cambodia||Phnom Penh|11.6|104.9|SEA|17.6|47|2.0|A|12682
VNM|704|Vietnam|Vietnam||Hanoi|21.0|105.8|SEA|101|470|1.9|C|45675
MYS|458|Malaysia|Malaysia||Kuala Lumpur|3.1|101.7|SEA|35.6|440|0.9|D|64485
SGP|702|Singapore|Singapore||Singapore|1.3|103.8|SEA|6.0|550|2.7|H|00010
BRN|096|Brunei|Brunei||Bandar Seri Begawan|4.9|114.9|SEA|0.46|15.5|2.9|M|80183
IDN|360|Indonesia|Indonesia||Jakarta|-6.2|106.8|MSE|283|1400|0.7|D|78685
PHL|608|Philippines|Philippines||Manila|14.6|121.0|MSE|115.8|470|1.3|D|25565
TLS|626|Timor-Leste|Timor-Leste||Dili|-8.6|125.6|MSE|1.4|2.0|1.3|D|41246
PNG|598|Papua New Guinea|Papua New Guinea||Port Moresby|-9.4|147.2|OCE|10.6|32|0.3|H|57298
AUS|036|Australia|Australia||Canberra|-35.3|149.1|OCE|27|1800|2.0|D|89632
NZL|554|New Zealand|New Zealand||Wellington|-41.3|174.8|OCE|5.3|260|1.2|D|33696
SLB|090|Solomon Islands|Solomon Is.||Honiara|-9.4|160.0|OCE|0.8|1.8|0.1|D|03285
VUT|548|Vanuatu|Vanuatu||Port Vila|-17.7|168.3|OCE|0.33|1.2|0.1|D|01265
FJI|242|Fiji|Fiji||Suva|-18.1|178.4|OCE|0.93|5.8|1.2|D|02365
NCL|540|New Caledonia|New Caledonia|FRA|Nouméa|-22.3|166.4|OCE|0.27|10|0|D|07254
ATF|260|French Southern Lands|Fr. S. Antarctic Lands|FRA|Port-aux-Français|-49.4|70.2|OCE|0.0001|0.001|0|D|00035
ATA|010|Antarctica|Antarctica|-|—|-80|0|OCE|0|0|0|-|00009
`;

const LANDLOCKED = new Set(('AFG ARM AUT AZE BDI BFA BOL BWA BLR BTN CAF TCD CZE SWZ ETH HUN KAZ XKX KGZ LAO LSO LUX MWI MLI MDA MNG NPL NER MKD '
  + 'PRY RWA SRB SVK SSD CHE TJK TKM UGA UZB ZMB ZWE').split(' '));
const NUCLEAR = new Set('USA RUS CHN GBR FRA IND PAK PRK ISR'.split(' '));

/* ---------- geometry ---------- */
function load(name) { return JSON.parse(fs.readFileSync(path.join(ROOT, 'public/assets/world', name), 'utf8')); }
function decodeArcs(topo) {
  const { scale, translate } = topo.transform;
  return topo.arcs.map((arc) => { let x = 0, y = 0; return arc.map(([dx, dy]) => { x += dx; y += dy; return [x * scale[0] + translate[0], y * scale[1] + translate[1]]; }); });
}
function rings(geom) { return geom.type === 'Polygon' ? [geom.arcs] : geom.type === 'MultiPolygon' ? geom.arcs : []; }
function ringAreaKm2(ring, arcs) {
  const pts = [];
  for (const i of ring) { const a = i < 0 ? arcs[~i].slice().reverse() : arcs[i]; for (let k = pts.length ? 1 : 0; k < a.length; k++) pts.push(a[k]); }
  const R = 6371, rad = Math.PI / 180; let sum = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [l1, p1] = pts[i], [l2, p2] = pts[i + 1];
    let d = (l2 - l1); if (d > 180) d -= 360; if (d < -180) d += 360;
    sum += d * rad * (2 + Math.sin(p1 * rad) + Math.sin(p2 * rad));
  }
  return Math.abs(sum * R * R / 2);
}
function areaOf(geom, arcs) {
  let total = 0;
  for (const poly of rings(geom)) poly.forEach((ring, i) => { const a = ringAreaKm2(ring, arcs); total += i === 0 ? a : -a; });
  return total;
}

const rows = TABLE.trim().split('\n').map((line) => {
  const f = line.split('|');
  if (f.length !== 14) throw new Error('bad row: ' + line);
  return { iso3: f[0], num: f[1], name: f[2], feature: f[3], owner: f[4], capital: f[5], lat: +f[6], lon: +f[7], region: f[8], pop: +f[9], gdp: +f[10], mil: +f[11], gov: f[12], digits: f[13] };
});
const byFeature = new Map(rows.map((r) => [r.feature, r]));

const t110 = load('countries-110m.json'), t50 = load('countries-50m.json');
const arcs110 = decodeArcs(t110), arcs50 = decodeArcs(t50);
const arcOwner = new Map();
const neighbours = new Map(rows.map((r) => [r.iso3, new Set()]));
for (const g of t110.objects.countries.geometries) {
  const row = byFeature.get(g.properties.name);
  if (!row) throw new Error('110m feature without a catalog row: ' + g.properties.name);
  if ((g.id ?? '') !== row.num) throw new Error(`id mismatch for ${row.iso3}: ${g.id} vs ${row.num}`);
  row.area = areaOf(g, arcs110); row.in110 = true;
  for (const poly of rings(g)) for (const ring of poly) for (const i of ring) {
    const k = i < 0 ? ~i : i; const other = arcOwner.get(k);
    if (other && other !== row.iso3) { neighbours.get(row.iso3).add(other); neighbours.get(other).add(row.iso3); } else arcOwner.set(k, row.iso3);
  }
}
for (const g of t50.objects.countries.geometries) {
  const row = byFeature.get(g.properties.name);
  if (row && !row.in110) { row.area = areaOf(g, arcs50); if ((g.id ?? '') !== row.num) throw new Error('50m id mismatch ' + row.iso3); }
}
// Borders the 110 m simplification loses, and the one land border of a 50 m-only state.
for (const [a, b] of [['SGP', 'MYS'], ['HKG', 'CHN'], ['MAC', 'CHN']]) { neighbours.get(a).add(b); neighbours.get(b).add(a); }

const q = (s) => `'${s.replace(/'/g, "\\'")}'`;
const lines = rows.map((r) => {
  if (!(r.area > 0)) throw new Error('no area for ' + r.iso3);
  const area = r.area >= 1000 ? Math.round(r.area / 100) * 100 : Math.max(1, Math.round(r.area));
  const flags = (LANDLOCKED.has(r.iso3) ? 'L' : '') + (NUCLEAR.has(r.iso3) ? 'N' : '') + (r.in110 ? '' : 'S');
  return `  [${q(r.iso3)}, ${q(r.num)}, ${q(r.name)}, ${q(r.feature)}, ${q(r.owner)}, ${q(r.capital)}, ${r.lat}, ${r.lon}, ${q(r.region)}, ${area}, ${r.pop}, ${r.gdp}, ${r.mil}, ${q(r.gov)}, ${q(r.digits)}, ${q(flags)}, ${q([...neighbours.get(r.iso3)].sort().join(' '))}],`;
});
const totalPop = rows.reduce((s, r) => s + r.pop, 0), totalGdp = rows.reduce((s, r) => s + r.gdp, 0);
const out = `/**
 * GENERATED by tests/tools/build-nations.cjs — edit the table there, not this file.
 *
 * Earth's territories: every feature of the Natural Earth 1:110m country map (plus a few small
 * states that only the 1:50m map shows). Land area and land neighbours are computed from that
 * geometry. Population, GDP, military spending, government and resource endowments are
 * APPROXIMATIONS from general knowledge of the mid-2020s — rounded, not authoritative statistics.
 * Only their proportions enter the simulation: nations hold shares of the global civilization
 * model's population and output, so the totals always reconcile with it
 * (catalog sums: ${(totalPop / 1000).toFixed(2)} billion people, ${(totalGdp / 1000).toFixed(1)} trillion $).
 *
 * Tuple: iso3, Natural Earth numeric id ('' = none), name, Natural Earth feature name, owner iso3
 * ('' = sovereign, '-' = unclaimed), capital, capital latitude, longitude, region, land km²,
 * population (millions), GDP (billion $), military spending (% of GDP), government code,
 * endowment digits 0-9 (energy, minerals, arable land, fresh water, terrain roughness),
 * flags (L landlocked, N nuclear-armed, S only on the 1:50m map), land neighbours (iso3).
 */
export type TerritoryTuple = readonly [string, string, string, string, string, string, number, number, string, number, number, number, number, string, string, string, string];

export const TERRITORY_ROWS: readonly TerritoryTuple[] = [
${lines.join('\n')}
];
`;
fs.writeFileSync(path.join(ROOT, 'src/sim/data/nations.ts'), out);
console.log(`${rows.length} territories, ${rows.filter((r) => !r.owner).length} sovereign; pop ${totalPop.toFixed(0)} M, gdp ${totalGdp.toFixed(0)} B`);
const missing = t110.objects.countries.geometries.filter((g) => !byFeature.has(g.properties.name));
console.log('missing', missing.length);
