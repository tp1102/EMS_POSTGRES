function normalizeLines(raw) {
  // Trả về mảng line dạng string, đã tách các trường hợp Excel bị đọc thành số thập phân
  // Ví dụ: 11.23 -> ["11","23"], 25.29 -> ["25","29"], 3.7 -> ["3","7"].
  const out = [];
  const push = (v) => {
    const s = String(v ?? '').trim();
    if (!s) return;
    if (!out.includes(s)) out.push(s);
  };

  if (raw === null || raw === undefined) return out;

  const handleToken = (tok) => {
    const t = String(tok ?? '').trim();
    if (!t) return;

    // Trường hợp "11.23" do Excel đọc số thập phân
    if (/^\d+\.\d+$/.test(t)) {
      const parts = t.split('.').filter(Boolean);
      if (parts.length === 2) {
        const a = String(parseInt(parts[0], 10));
        const b = String(parseInt(parts[1], 10));
        if (a !== 'NaN') push(a);
        if (b !== 'NaN') push(b);
        return;
      }
    }

    // Trường hợp "11,23" hoặc "11;23" hoặc "11/23"
    t.split(/[;,/]/)
      .map((x) => x.trim())
      .filter(Boolean)
      .forEach((x) => {
        if (/^\d+\.\d+$/.test(x)) {
          // lồng thêm lần nữa
          handleToken(x);
        } else {
          push(x);
        }
      });
  };

  if (typeof raw === 'number' && !Number.isInteger(raw)) {
    // số thập phân: 11.23
    handleToken(String(raw));
  } else if (Array.isArray(raw)) {
    raw.forEach(handleToken);
  } else {
    // string / number / other
    handleToken(String(raw));
  }

  return out;
}

module.exports = { normalizeLines };
