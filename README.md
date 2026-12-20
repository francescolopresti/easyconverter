# EasyConverter

Convertitore di documenti e immagini **che gira interamente nel browser**: nessun file viene caricato su un server. Funziona su desktop e su cellulare ed è installabile come app (PWA), anche offline.

## Conversioni

| Da | A |
|---|---|
| DOCX | PDF · PNG · JPG · HTML · TXT |
| PDF | PNG · JPG · SVG · DOCX · TXT |
| PNG / JPG / WEBP / GIF / BMP | PNG · JPG · WEBP · PDF · SVG |
| SVG | PNG · JPG · WEBP · PDF |
| TXT / Markdown | PDF · DOCX · HTML · PNG |
| HTML | PDF · PNG · JPG · DOCX · TXT |

### Immagine → SVG
- **A colori** (da 2 a 48 colori) oppure **bianco e nero** (solo tracciati neri su sfondo trasparente: ideale per loghi, plotter, laser, Cricut)
- Livello di dettaglio basso / medio / alto
- **Rimozione sfondo** opzionale:
  - *Rapida* — per sfondi uniformi, istantanea e offline
  - *AI* — per foto con sfondi complessi; al primo uso scarica il modello (~40 MB) da CDN

Altre funzioni: più immagini unite in un unico PDF (A4 o dimensione originale), scelta delle pagine e della risoluzione dei PDF, qualità JPG/WEBP, rimozione sfondo anche per PNG/WEBP, download di tutto in .zip, condivisione diretta da mobile, incolla dagli appunti.

> I vecchi file **.doc** (Word 97-2003) non sono leggibili nel browser: salvali come .docx.
> DOCX → PDF produce pagine A4 come immagini ad alta risoluzione (il testo non è selezionabile).

## Uso

Apri `index.html` tramite un server web (es. GitHub Pages). In locale:

```bash
python3 -m http.server 8000
# poi apri http://localhost:8000
```

Su cellulare: apri il sito e scegli **Aggiungi a schermata Home** / **Installa app**.

## Librerie
Caricate su richiesta da jsDelivr (versioni bloccate) e salvate in cache dal service worker per l'uso offline: pdf.js, jsPDF, mammoth.js, html2canvas, JSZip, docx, ImageTracer.js. Rimozione sfondo AI: @imgly/background-removal (caricata on demand).
