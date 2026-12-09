# Сайтын загвар/логикийг засах бол dev/template.html-ийг засаад:
#   python3 dev/build.py
# гэж ажиллуулна. Энэ нь public/index.html доторх загварыг шинэчилнэ.
import json, re, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
page = root / 'public' / 'index.html'
h = page.read_text(encoding='utf-8')
tpl = (root / 'dev' / 'template.html').read_text(encoding='utf-8')
enc = json.dumps(tpl, ensure_ascii=False).replace('</', '<\\u002F')
m = re.search(r'(<script type="__bundler/template">\s*)(.*?)(\s*</script>)', h, re.S)
page.write_text(h[:m.start(2)] + enc + h[m.end(2):], encoding='utf-8')
print('public/index.html шинэчлэгдлээ')
