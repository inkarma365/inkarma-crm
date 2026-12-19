/**
 * Croatian text of the "Novosti" releases (the Italian source is `NEWS` in src/domain/news.ts).
 *
 * Keyed by release number `n`; items in the same order as in `NEWS`. The `adminOnly` flag is not
 * repeated here: it stays in `NEWS`, and the filter is applied to the items by index.
 *
 * Italian stays the source: when a release is added to `NEWS`, add its translation here.
 * tests/unit/i18n-news.test.ts fails when a release has no translation.
 */

import { NEWS, newsFor, type NewsRelease, type NewsRole } from "@/domain/news";
import type { Locale } from "./locales";

export type NewsTranslation = { title: string; items: { title: string; text: string }[] };

/** Croatian text of each release, by release number `n`; items in the same order as `NEWS`. */
export const NEWS_HR: Readonly<Record<number, NewsTranslation>> = {
  19: {
    title: "Manje e-mailova od stanja usluga",
    items: [
      {
        title: "Nema više upozorenja za certifikate koji uskoro istječu",
        text: "Kad sigurnosni certifikat neke usluge uskoro istječe, više ne stiže nikakav e-mail ni obavijest: istek i dalje vidiš na stranici /health i u postavkama stanja usluga. Upozorenja za uslugu koja ne odgovara ili ponovno odgovara ostaju kao prije.",
      },
    ],
  },
  18: {
    title: "Novi logotip inKarme",
    items: [
      {
        title: "Isti logotip kao na web stranici",
        text: "CRM sada prikazuje logotip s inkarma.it: u izborniku lijevo, u gornjoj traci na mobitelu, na stranici za prijavu i na zaslonu koji se pojavi kad otvoriš aplikaciju instaliranu na mobitelu.",
      },
      {
        title: "I za klijente",
        text: "E-mailovi klijentima, ponude, PDF dokumenti i stranice koje klijenti otvaraju preko poveznica na vrhu imaju logotip inKarme umjesto samo naziva.",
      },
      {
        title: "Gdje ga promijeniti",
        text: "Logotip za klijente mijenjaš ili uklanjaš u Postavke › Logotip.",
      },
    ],
  },
  17: {
    title: "Domene i bez klijenta",
    items: [
      {
        title: "Klijent više nije obavezan",
        text: "Kad dodaješ ili uređuješ domenu, polje klijenta možeš ostaviti prazno: na primjer za domene agencije ili one koje još nisu dodijeljene. Domena se i dalje provjerava: istek, DNS i stanje web stranice kao i uvijek.",
      },
      {
        title: "Bez klijenta nema upozorenja",
        text: "Ako domena nema klijenta, nitko ne dobiva upozorenje o isteku, a prekidač „E-mail s podsjetnikom klijentu“ ostaje isključen. Domena se ne prikazuje ni na stranici „Obnove“: njezin istek vidiš na stranici „Domene“.",
      },
      {
        title: "Poveži ga kasnije",
        text: "Klijenta možeš povezati kad god želiš putem „Uredi“ na stranici domene, a zatim po potrebi uključiti upozorenje. Isto tako možeš ukloniti klijenta s domene, ako nijedna njegova usluga nije povezana s tom domenom.",
      },
    ],
  },
  16: {
    title: "Bilješke: tvoje zabilješke uvijek pri ruci",
    items: [
      {
        title: "Nova stavka „Bilješke“",
        text: "U izborniku je stavka „Bilješke“: ovdje zapisuješ sve tekstove koje želiš imati pri ruci, na primjer odgovore koje često koristiš. Gumbom „Nova bilješka“ daješ bilješci naziv i upisuješ tekst. Svoje bilješke vidiš samo ti.",
      },
      {
        title: "Pregled i kopiranje",
        text: "Prijeđi mišem preko bilješke da je pročitaš cijelu bez otvaranja i pritisni „Kopiraj“ da kopiraš njezin tekst. Klikom na bilješku je uređuješ ili brišeš; na vrhu možeš pretraživati bilješke po nazivu ili tekstu.",
      },
    ],
  },
  15: {
    title: "Vanjski AI agenti: agent može raditi u CRM-u s vlastitim ključem",
    items: [
      {
        title: "Ključevi i servisni računi",
        text: "U novoj stavci Postavki za vanjske agente stvaraš servisni račun (identitet agenta, bez lozinke) i generiraš mu ključ. Ključ se vidi samo jednom: kopiraj ga odmah. Svaki ključ ima rok valjanosti i možeš ga ograničiti na određene IP adrese.",
      },
      {
        title: "Uska prava koja se mogu smanjiti",
        text: "Biraš „Samo čitanje“, „Operativno“ ili pojedinačna prava: najosjetljivija (kontakt s klijentima, zatvaranje projekata, pošta) biraju se samo ručno i istaknuta su. Nakon stvaranja prava i dnevna ograničenja mogu se samo smanjiti; za proširenje treba novi ključ.",
      },
      {
        title: "Zapisnik, prekidač i opoziv",
        text: "Zapisnik prikazuje svaki zahtjev agenta, s filtrima i izvozom u CSV. Ključ možeš odmah opozvati ili prekidačem isključiti sav vanjski pristup. Svi administratori dobivaju obavijest kada se ključ stvori, opozove ili smanji, a za izmjene je potrebna prijava mlađa od 15 minuta.",
      },
    ],
  },
  14: {
    title: "Dodatne usluge, plaćanja i opomene",
    items: [
      {
        title: "Dodatne usluge",
        text: "U kartici klijenta, u izborniku usluge odaberi „Dodaj dodatnu uslugu“: na primjer dodatni prostor za hosting. Prikazuje se ispod glavne usluge, a uz „Uskladi s rokom glavne usluge“ obje istječu isti dan.",
      },
      {
        title: "Zabilježi obnovu",
        text: "Gumb „Obnovljeno“ sada se zove „Zabilježi obnovu“: upišeš iznos, način plaćanja i je li već plaćeno. Ono što još treba naplatiti nalazi se na stranici „Obnove“, pod „Za naplatu“, uz gumb „Označi plaćeno“.",
      },
      {
        title: "Stanje svake usluge",
        text: "Uz svaku uslugu odmah vidiš je li aktivna, pred istekom, istekla ili za naplatu te kako klijent plaća.",
      },
      {
        title: "Obavijesti po mjeri i opomene",
        text: "Za svaku uslugu možeš odabrati koliko dana ranije obavijestiti klijenta. Mogu se uključiti i opomene: ako usluga istekne, a obnova nije zabilježena, klijent sam dobiva podsjetnik za plaćanje.",
      },
      {
        title: "Opomene treba uključiti",
        text: "Na početku su isključene. Uključuješ ih u Postavkama, pod „Obnove i upozorenja“: odnose se samo na usluge koje istječu od tog dana nadalje. Na istoj stranici biraš kada se šalju, pišeš njihov tekst i upisuješ upute za plaćanje (na primjer IBAN) koje se prikazuju u e-porukama.",
      },
      {
        title: "Poslane e-poruke",
        text: "Nova stranica „Poslane e-poruke“ navodi automatske e-poruke CRM-a: kome su poslane, kada i jesu li otišle. One koje nisu uspjele, a nemaju privitke, mogu se ponovno poslati. Tekst svake e-poruke ostaje čitljiv 90 dana. Nalaze se i u kartici klijenta.",
      },
    ],
  },
  13: {
    title: "CRM sada govori i hrvatski",
    items: [
      {
        title: "Svatko na svom jeziku",
        text: "Svaki račun ima svoj jezik: talijanski ili hrvatski. Izbornici, stranice, upozorenja, obavijesti i sažeci asistenta stižu na jeziku koji odabereš, a ostalim kolegama se ništa ne mijenja.",
      },
      {
        title: "Gdje se mijenja",
        text: "Otvori svoj „Profil“, odjeljak „Jezik“: odaberi i pritisni „Spremi jezik“. Promjena vrijedi odmah, na svim tvojim uređajima.",
      },
      {
        title: "Klijentima se piše na talijanskom",
        text: "E-mailovi, ponude, dokumenti za potpis i stranice za klijente ostaju na talijanskom, i kada ih šalje netko tko koristi hrvatski. Tekstovi koje ste sami upisali također ostaju kakvi jesu: naslovi, bilješke, brief i poruke.",
      },
      {
        title: "Jezik novih računa",
        text: "Postavke › Korisnici: odaberi jezik kada otvaraš račun. Kasnije ga možeš promijeniti u izborniku uz ime. U Postavke › Kategorije možeš i kategorijama i uslugama dati hrvatski naziv.",
      },
    ],
  },
  12: {
    title: "Podrška: klijenti otvaraju zahtjeve na posebnoj stranici, a ti ih vodiš na jednom mjestu",
    items: [
      {
        title: "Stranica za traženje pomoći",
        text: "Klijenti otvaraju zahtjev na „/tickets“ u CRM-u, bez registracije: ispune obrazac, dobiju e-mail i potvrde ga jednim klikom. Od tada zahtjev prate na privatnoj stranici, gdje čitaju odgovore, pišu, zatvaraju ga, ponovno otvaraju i ostavljaju ocjenu.",
      },
      {
        title: "I e-mailovi podrške postaju zahtjevi",
        text: "E-mailovi koji stignu u pretinac podrške sami postaju zahtjevi, a odgovori klijenata vežu se uz pravi zahtjev, stigli oni e-mailom ili preko portala.",
      },
      {
        title: "Radni stol „Podrška“",
        text: "U izborniku je „Podrška“: vidiš zahtjeve za obradu, one u kašnjenju i svoje, dodjeljuješ, mijenjaš status i prioritet, pišeš interne bilješke, koristiš gotove odgovore, spajaš duplikate i označavaš neželjeno. Obećano vrijeme odgovora računa se samo u radnom vremenu.",
      },
      {
        title: "Asistent razvrstava i priprema skicu",
        text: "Asistent čita svaki zahtjev, predlaže kategoriju, prioritet i sažetak, pokazuje slične već riješene zahtjeve i priprema skicu odgovora. Nikad sam ne piše klijentu: odgovaraš ti, a još nekoliko sekundi možeš poništiti.",
      },
      {
        title: "U kartici klijenta i u „Danas“",
        text: "U kartici klijenta nalaze se njegovi zahtjevi, a u „Danas“ oni koji čekaju tvoj odgovor. Iz pretraživanja zahtjev možeš pronaći i po tekstu poruka.",
      },
      {
        title: "Uključivanje i pravila",
        text: "U Postavke › Podrška biraš pretinac podrške, uključuješ uslugu i podešavaš kategorije, automatska dodjeljivanja, radno vrijeme, rokove odgovora, gotove odgovore i blokirane pošiljatelje. Obrazac ima zaštitu od automatskih poruka.",
      },
    ],
  },
  11: {
    title: "Pošta: svi e-mail pretinci na jednom mjestu, a asistent priprema odgovore",
    items: [
      {
        title: "Svi pretinci zajedno",
        text: "U izborniku je „Pošta“: čitaj i piši iz svih pretinaca agencije na jednoj stranici. Svaki pretinac ima svoju boju, u obliku poštanske marke, pa odmah vidiš odakle dolazi e-mail i s kojeg pretinca odgovaraš. Možeš gledati i jedan po jedan pretinac.",
      },
      {
        title: "Asistent čita i sređuje",
        text: "Svaki dolazni e-mail čita asistent: u jednom retku ti kaže o čemu se radi, koliko je važan (hitno, važno, uobičajeno, nisko) i izgleda li kao neželjena pošta ili pokušaj prijevare. Ako pogriješi, ispravi ga s „Ispravi“: sljedeći put će to pamtiti.",
      },
      {
        title: "Skice spremne, šalje se samo ono što odobriš ti",
        text: "Za e-mailove koji traže odgovor asistent priprema skicu, napisanu prema podacima agencije i tvojim uputama. Ništa ne šalje samo od sebe: pregledaš je, ako želiš ispraviš, i pritisneš „Odobri i pošalji“. Nekoliko sekundi još možeš poništiti slanje.",
      },
      {
        title: "Za odobrenje",
        text: "U prikazu „Za odobrenje“ redom nalaziš sve skice asistenta, s originalnim e-mailom uz njih: odobriš, izmijeniš ili odbaciš u nekoliko dodira. U „Skice i zakazano“ nalaze se napola napisani e-mailovi i oni koji čekaju slanje.",
      },
      {
        title: "Bilteni pod kontrolom",
        text: "U „Pretplate“ vidiš biltene i reklamne e-mailove koji stižu, koliko ih dobivaš i koliko ih otvaraš. S „Odjavi pretplatu“ skidaš se s popisa; s „Blokiraj“ ti takvi e-mailovi više ne ulaze u pristiglu poštu.",
      },
      {
        title: "Praktični prikazi",
        text: "Važno, Za odgovor, Čeka odgovor, Sa zvjezdicom, Odgođeno, Bilteni i Sumnjiva neželjena pošta: svaki prikaz skuplja e-mailove sa svih pretinaca kojima imaš pristup. Na „Danas“ vidiš koliko ti e-mailova čeka.",
      },
      {
        title: "Pretinci, asistent i pravila",
        text: "U Pošti › Postavke dodaješ pretince uz pomoć vodiča te za svaki biraš svrhu, potpis, tko ga smije vidjeti i koji model umjetne inteligencije koristi. Unosiš podatke o agenciji, koje asistent uvijek čita prije pisanja, posebne upute (vještine) za svaki pretinac, automatska pravila i mjesečni proračun asistenta.",
      },
    ],
  },
  10: {
    title: "Ponuda na službenom zaglavlju, s logotipom, i saznaj kada je otvorena",
    items: [
      {
        title: "Ponuda ima svoju poveznicu",
        text: "Kad pošalješ ponudu, klijent dobiva posebnu poveznicu: vidi ponudu na službenom zaglavlju, s logotipom i tvojim podacima, i odobrava je ili odbija upravo tamo. Ako je kasnije ažuriraš, stara verzija ostaje čitljiva i upozorava da je zamijenjena.",
      },
      {
        title: "PDF u privitku ili samo poveznica",
        text: "Kad šalješ ponudu, biraš „Poveznica + PDF u privitku“ ili „Samo poveznica“. U kartici projekta nalaze se i „Kopiraj poveznicu“ i „Preuzmi PDF“, pa je pošalji kako hoćeš, primjerice na WhatsAppu.",
      },
      {
        title: "Znaš je li otvorena",
        text: "U kartici projekta vidiš „Još nije otvoreno“ ili kada i s kojeg telefona ili računala ju je klijent otvorio. Pri prvom otvaranju onaj tko vodi projekt dobiva obavijest, a u popisu se uz status pojavljuje oko. Tvoji pregledi i pregledi automatskih programa ne računaju se. Otvaranje priloženog PDF-a ne može se znati: vidi se samo otvaranje poveznice.",
      },
      {
        title: "Službeni logotip",
        text: "U Postavkama, u odjeljku „Logotip“, prenosiš logotip agencije: pojavljuje se na ponudama, projektnim listovima, e-mailovima i stranicama za klijente.",
      },
      {
        title: "Ponude po mjeri",
        text: "U Postavkama, u odjeljku „Ponude“, biraš napomenu ispod ukupnog iznosa (primjerice „Iznosi bez PDV-a“), koliko se dana valjanosti ispisuje i prilaže li se PDF obično. Poveznica nikad ne istječe.",
      },
    ],
  },
  9: {
    title: "Jedan popis projekata, s kategorijama",
    items: [
      {
        title: "Svi projekti zajedno",
        text: "Više nema podjele na „Web projekte“ i „Marketing“: u izborniku nalaziš jednu stavku, „Projekti“. Stare poveznice i knjižne oznake i dalje rade.",
      },
      {
        title: "Više kategorija po projektu",
        text: "Svaki projekt može imati jednu ili više kategorija (Web stranice, Marketing, AI, Automatizacija) i, ako želiš, posebne usluge poput E-commerce ili SEO. Na popisu filtriraš po kategoriji jednim dodirom, a u kalendaru vidiš boje kategorija.",
      },
      {
        title: "Nove šifre",
        text: "Novi projekti imaju šifru PRJ-godina-broj. Postojeće šifre (WEB i MKT) ostaju kakve jesu.",
      },
      {
        title: "Jedinstveni uvjeti",
        text: "Uvjeti usluge su jedan tekst koji vrijedi za sve projekte. Potpisi koji su već prikupljeni ne mijenjaju se.",
      },
      {
        title: "Kategorije i usluge po mjeri",
        text: "U Postavkama, u odjeljku „Kategorije“, dodaješ, preimenuješ, bojaš, preslažeš ili arhiviraš kategorije i usluge. U „Pravilima“ biraš kategoriju i uslugu koje određuju kome se dodjeljuju novi projekti.",
      },
    ],
  },
  8: {
    title: "Korisne poveznice na dnu izbornika",
    items: [
      {
        title: "Brze poveznice",
        text: "Na dnu izbornika mogu se pojaviti korisne poveznice koje odabere administrator; otvaraju se u novoj kartici.",
      },
      {
        title: "Odaberi poveznice",
        text: "U Postavkama, u odjeljku „Poveznice“, dodaješ naziv i adresu, mijenjaš redoslijed, preimenuješ ili uklanjaš poveznice. Uz „Samo administratori“ poveznicu vidiš samo ti i ostali administratori.",
      },
    ],
  },
  7: {
    title: "Termini stižu u Google Calendar na telefonu",
    items: [
      {
        title: "Poveži Google Calendar",
        text: "U svom Profilu, u odjeljku „Google Calendar“, možeš povezati svoj Google račun. CRM stvara kalendar „inKarma CRM“ s terminima dodijeljenima tebi, a telefon te podsjeća svojim podsjetnicima.",
      },
      {
        title: "Promjene se vraćaju u CRM",
        text: "Ako na telefonu pomakneš ili preimenuješ termin iz tog kalendara ili napraviš novi, CRM se sam ažurira unutar nekoliko minuta. Ako ga izbrišeš, uklanjaš se s tog termina; ostali ga i dalje imaju. Ako je termin promijenjen na oba mjesta, vrijedi ono iz CRM-a.",
      },
      {
        title: "Odaberi podsjetnike",
        text: "Za termine s vremenom i za cjelodnevne termine biraš koliko unaprijed želiš dobiti obavijest ili bez podsjetnika. Tu su i „Sinkroniziraj sada“ i „Odspoji“.",
      },
      {
        title: "Pazi na staru poveznicu",
        text: "Ako je u Google Calendar već dodana poveznica kalendara iz Profila, ukloni je: inače vidiš svaki termin dvaput. Poveznica i dalje je korisna za Apple Kalendar.",
      },
      {
        title: "Postavljanje",
        text: "Prije korištenja treba ga jednom aktivirati s Google podacima za prijavu agencije (upute su u vodiču za instalaciju). Dok nije aktivirano, u Profilu piše „Nije konfigurirano“.",
      },
    ],
  },
  6: {
    title: "Jasnija stranica o stanju usluga",
    items: [
      {
        title: "Službeni inKarma logotip",
        text: "Logotip i ikona CRM-a (kartica preglednika, instalirana aplikacija, prijava) sada su službeni inKarma znak.",
      },
      {
        title: "Novi izgled",
        text: "Javna stranica /health ima novi izgled: na vrhu rečenica odmah kaže radi li sve, zatim se u jednom okviru vidi kako su prošle sve usluge u posljednja 24 sata, a ispod su pojedinosti za svaku uslugu.",
      },
      {
        title: "Podaci nisu svježi",
        text: "Ako su provjere za neku uslugu stale, stranica više ne piše da sve radi: javlja da neke usluge nemaju svježe podatke.",
      },
    ],
  },
  5: {
    title: "Stanje inKarma usluga",
    items: [
      {
        title: "Javna stranica o stanju usluga",
        text: "Na adresi /health svatko, i bez prijave, vidi rade li inKarma usluge (e-pošta, pohrana u oblaku, hosting stranica): stanje svake, koliko su bile dostupne u posljednja 24 sata i u posljednjih 7 dana, kada istječu certifikati i eventualni prekidi. Osvježava se sama svake minute. Na stranici za prijavu postoji mala poveznica „health“.",
      },
      {
        title: "Obavijesti o uslugama",
        text: "Ako usluga prestane odgovarati ili certifikat uskoro istječe, onaj tko je naveden dobiva obavijest; još jedna obavijest stiže kad ponovno postane dostupna.",
      },
      {
        title: "Stanje usluga u postavkama",
        text: "U Postavkama, u odjeljku za stanje usluga, odlučuješ što provjeravati i kojim provjerama (web stranica, portovi e-pošte, domena), svakih koliko minuta i tko se obavještava. Uz „Testiraj sada“ odmah vidiš rezultat, uključujući tehničke pojedinosti koje javna stranica ne prikazuje.",
      },
    ],
  },
  4: {
    title: "Projekti i novi izgled e-mailova",
    items: [
      {
        title: "Poslovi postaju projekti",
        text: "Organiziraj posao po područjima: web i marketing, prati faze, dodaj predviđeni rok isporuke i povezanu domenu. Kartica projekta okuplja pojedinosti i uvjete.",
      },
      {
        title: "Novi izgled e-mailova",
        text: "E-mailovi imaju novi izgled s nazivom tvrtke i gumbom za pristup informacijama.",
      },
      {
        title: "Pregled i testiranje e-mailova",
        text: "U Postavkama možeš pregledati e-mailove i poslati testnu poruku na svoju adresu.",
      },
    ],
  },
  3: {
    title: "Domene, usluge, obnove, dokumenti i prijenosi datoteka",
    items: [
      {
        title: "Domene klijenata pod kontrolom",
        text: "Na novoj stranici „Domene“ (u izborniku) vidiš sve domene klijenata: kada su registrirane, kada istječu, gdje su registrirane i tko upravlja DNS-om. CRM te podatke čita sam. Svakih 5 minuta provjerava i je li stranica online i ne prikazuje li greške (stranica nije pronađena, stranica nije dostupna…): ako neka stranica ne radi, onaj tko je naveden u postavkama dobiva obavijest. Domenu možeš dodati sa stranice Domene ili iz kartice klijenta.",
      },
      {
        title: "Usluge i troškovi svakog klijenta",
        text: "U kartici klijenta okvir „Usluge i troškovi“ okuplja hosting, e-mail pretince, dodatni prostor i ostale usluge: cijenu, koliko se često obnavljaju (mjesečno, tromjesečno, godišnje…) i datum sljedeće obnove, uz ukupan iznos za godinu. Kad je klijent platio, pritisni „Obnovljeno“ i datum prelazi na sljedeće razdoblje.",
      },
      {
        title: "Obnove i automatski podsjetnici",
        text: "Stranica „Obnove“ pokazuje što ističe u sljedećim danima i koliko će se naplatiti. Mjesec dana prije isteka klijent sam dobiva e-mail s popisom onoga što treba obnoviti i ukupnim iznosom. U kartici klijenta vidiš poslane e-mailove i sljedeći podsjetnik; ako slanje ne uspije, možeš ga ponovno pokušati.",
      },
      {
        title: "Dokumenti i ponude klijenta",
        text: "U kartici klijenta možeš prenijeti ponude, ugovore i račune (PDF, Word, Excel, slike, do 15 MB), označiti iznos i je li ponuda prihvaćena. U „Klijenti“ postoji i gumb „Novi klijent“.",
      },
      {
        title: "Datoteke i prijenosi, kao WeTransfer",
        text: "U izborniku „Datoteke i prijenosi“ nalaze se dva spremišta: prostor CRM-a i vanjski prostor Hetzner (bolji za velike datoteke). Možeš prenijeti i vrlo velike datoteke, stvarati mape, premještati, preuzeti sve u jednoj datoteci. S „Podijeli“ ili „Novi prijenos“ šalješ datoteke e-mailom s poveznicom: biraš dokle vrijedi, želiš li zaštitu lozinkom i treba li datoteke izbrisati po isteku. Kad primatelj preuzme, dobivaš obavijest.",
      },
      {
        title: "Preuzmi sve u jednoj datoteci",
        text: "U „Datoteke i prijenosi“ gumb „Preuzmi cijeli arhiv“ (ili „Preuzmi mapu“, ako si unutar mape) stavlja sve u jednu komprimiranu datoteku. Ako odabereš više datoteka ili mapa, „Preuzmi … stavki (ZIP)“ ih preuzima zajedno, bez ograničenja broja.",
      },
      {
        title: "Postavke podsjetnika i obavijesti",
        text: "U Postavkama › „Obnove i obavijesti“ biraš koliko se dana prije šalju podsjetnici, u koliko sati, tekst e-maila (s pregledom i testnom porukom za sebe) i tko dobiva obavijesti kad stranica ne radi.",
      },
    ],
  },
  2: {
    title: "E-mailovi klijentima i istaknute novosti",
    items: [
      {
        title: "E-mailovi klijentima sada se šalju",
        text: "U projektu vidiš je li poruka poslana; ako piše „greška“, klijenta obavijesti na drugi način.",
      },
      {
        title: "Novosti objašnjene ovdje",
        text: "Kad se nešto promijeni, otvori se ovaj prozor. Sve možeš ponovno pročitati kad hoćeš, u izborniku svog profila (na telefonu je krug s tvojim inicijalima, gore desno), pod stavkom „Novosti“.",
      },
    ],
  },
  1: {
    title: "Popis „Za obaviti“ i adrese",
    items: [
      {
        title: "Posloži zadatke",
        text: "Na stranici „Danas“ povuci kartice iz „Za obaviti“ redoslijedom koji želiš. Redoslijed vrijedi samo za tebe; s „Automatski redoslijed“ vraćaš onaj koji predlaže CRM.",
      },
      {
        title: "Tekstovi e-mailova",
        text: "U Postavkama › Poruke možeš promijeniti tekstove e-mailova i WhatsApp poruka koje se šalju klijentima.",
      },
      {
        title: "Urednije adrese",
        text: "Adresa klijenta ima zasebna polja za ulicu, kućni broj, poštanski broj, grad i županiju. Adrese upisane ranije ostaju kakve jesu.",
      },
    ],
  },
};

/**
 * The releases `role` can read (newsFor), in `locale`. Each Croatian item is taken by its ORIGINAL
 * position in `releases`: newsFor removes the admin-only items, so a plain index would shift the
 * translations of every item after a hidden one. A release or item without a translation falls
 * back to the Italian text.
 */
export function localizedNews(
  role: NewsRole,
  locale: Locale,
  releases: readonly NewsRelease[] = NEWS,
  translations: Readonly<Record<number, NewsTranslation>> = NEWS_HR,
): NewsRelease[] {
  const visible = newsFor(role, releases);
  if (locale === "it") return visible;
  return visible.map((release) => {
    const source = releases.find((r) => r.n === release.n);
    const translation = translations[release.n];
    if (!source || !translation) return release;
    return {
      ...release,
      title: translation.title,
      items: release.items.map((item) => {
        // newsFor keeps the item objects, so identity gives the position in the source release.
        const index = source.items.indexOf(item);
        const hr = index === -1 ? undefined : translation.items[index];
        return hr ? { ...item, title: hr.title, text: hr.text } : item;
      }),
    };
  });
}
