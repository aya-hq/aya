"""Cuts the Codex tiles out of their white canvas (codex/ -> cut/) and builds gallery.html."""
import base64, pathlib, re, subprocess
from make import SQ
H = pathlib.Path(__file__).parent; (H/"cut").mkdir(exist_ok=True)
(H/"cut/mask.svg").write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><path d="{SQ}" fill="#fff"/></svg>')
subprocess.run(["rsvg-convert","-w","1024",H/"cut/mask.svg","-o",H/"cut/mask.png"],check=True)
for f in sorted((H/"codex").glob("*.png")):
    box = subprocess.run(["magick",f,"-fuzz","9%","-format","%@","info:"],capture_output=True,text=True,check=True).stdout
    w,h,x,y = map(int,re.match(r"(\d+)x(\d+)\+(\d+)\+(\d+)",box).groups()); print(f.name,w,h,x,y)
    s = min(w,h)-10; x += (w-s)//2; y += 5
    subprocess.run(["magick",f,"-crop",f"{s}x{s}+{x}+{y}","+repage","-resize","836x836!","-background","none","-gravity","center","-extent","1024x1024",H/"cut/mask.png","-compose","DstIn","-composite",H/"cut"/f.name],check=True)
N = {"01-code-eye":"Oko z nawiasów < • >","02-chevron-a":"A z promptu i kursora","03-iris-panes":"Tęczówka z paneli","04-iris-refined":"Obecna, uproszczona","05-aya-face":"aya, która patrzy","06-prompt-pupil":"Prompt w źrenicy","07-owl":"Sowa na straży","08-sunrise":"Wschód","09-aperture":"Przesłona","10-window-buddy":"Terminal z twarzą","11-agents-orbit":"Agenci na orbicie","12-split-eye":"Oko w splicie",
"aperture":"Przesłona","glass-eye":"Szklane oko","iris-panes":"Tęczówka z paneli","monolith-a":"A z kursorem","owl":"Sowa","prompt-eye":"Oko z promptem","robot":"Terminal z twarzą","sunrise-eye":"Wschód"}
def uri(f,s):
    b = subprocess.run(["magick",f,"-resize",f"{s}x{s}","-quality","88","webp:-"],capture_output=True,check=True).stdout
    return "data:image/webp;base64,"+base64.b64encode(b).decode()
def card(tag,f,name):
    i = [uri(f,s) for s in (320,96,64,32)]
    small = "".join(f'<img src="{u}" width="{w}" height="{w}" alt="">' for u,w in zip(i[1:],(64,32,16)))
    return f'<figure><img class="big" src="{i[0]}" alt="{name}"><figcaption><b>{tag}</b> {name}</figcaption><div class="row"><span class="l">{small}</span><span class="d">{small}</span></div></figure>'
cx = "".join(card(f"C{k+1}",f,N[f.stem]) for k,f in enumerate(sorted((H/"codex").glob("*.png")) ) for f in [H/"cut"/f.name])
sv = "".join(card(f"S{k+1}",f,N[f.stem]) for k,f in enumerate(sorted((H/"svg").glob("*.png"))))
(H/"gallery.html").write_text(f'''<!doctype html><html lang="pl"><meta charset="utf-8"><title>Ikony Aya</title><style>
:root{{color-scheme:light dark}}body{{font:14px/1.45 system-ui;margin:24px;background:light-dark(#f4f5f7,#14171c);color:light-dark(#1b1f24,#e6e8eb)}}
h1{{font-size:22px;margin:0 0 20px}}h2{{font-size:16px;margin:32px 0 12px}}.g{{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:20px}}
figure{{margin:0}}.big{{width:100%;max-width:240px;display:block}}figcaption{{margin:0 0 8px}}.now{{max-width:240px}}
.row{{display:flex;flex-direction:column;align-items:flex-start;gap:6px}}.row span{{display:flex;align-items:center;gap:6px;padding:5px;border-radius:8px}}.l{{background:#fff}}.d{{background:#22262d}}
</style><h1>Ikony Aya: 20 propozycji</h1><div class="now">{card("Teraz",H/"../../build/icon.png","obecna ikona")}</div>
<h2>Codex</h2><div class="g">{cx}</div><h2>SVG</h2><div class="g">{sv}</div></html>''')
