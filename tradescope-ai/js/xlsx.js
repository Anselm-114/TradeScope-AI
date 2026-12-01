/* TradeScope AI — Excel 导出（xlsx）
 *
 * 为什么不用 SheetJS / exceljs：
 *   整站走的是"平台不压缩、首屏字节就是用户流量"这条路（网关实测不做 gzip）。
 *   SheetJS 完整版 900KB+，exceljs 600KB+，为了导出六个表拉一个比整个应用还大的库，
 *   不划算。而 .xlsx 的本质是一个 ZIP 里放几份 XML —— 我们要写的这张表只有
 *   纯文本和数字，没有图表、没有公式、没有图片，那就不需要那个库。
 *
 * 这里写的是最小实现，边界很清楚：
 *   ✓ 多工作表、列宽、表头样式、自动换行、冻结首行、数字单元格
 *   ✗ 不压缩（ZIP 用 store 方式）。代价是体积大一点（这张表通常 20–60KB），
 *     好处是不用带 inflate 实现，也就不可能"压坏了打不开"。
 *   ✗ 不写公式。写进去的每个格都是算好的值——Excel 打开就是结果，
 *     不会出现"打开后一片 #REF!"。
 *   ✗ 照片、图表、条件格式一概不做。
 *
 * 校验方式不靠肉眼：`v2-xlsx.js` 会把生成的字节省下来，用 Python 的 openpyxl
 * 真打开一遍，读回工作表名与关键单元格。打不开就是打不开，没有"应该能开"。
 */
window.TS = window.TS || {};

(function (TS) {
  'use strict';

  /* ---------------- CRC32（ZIP 必需） ---------------- */
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    var c = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function utf8(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
    /* 老 WebView 兜底。表格里的中文必须走这条，不能直接 charCodeAt。 */
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c >= 0xd800 && c <= 0xdbff) {
        var c2 = str.charCodeAt(++i);
        var cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
      } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return new Uint8Array(out);
  }

  /* ---------------- ZIP（仅 store，无压缩） ---------------- */
  function zipStore(files) {
    var chunks = [];
    var central = [];
    var offset = 0;

    files.forEach(function (f) {
      var name = utf8(f.name);
      var data = utf8(f.str);
      var crc = crc32(data);

      var lh = new Uint8Array(30 + name.length);
      var dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true); /* local file header */
      dv.setUint16(4, 20, true); /* version needed */
      dv.setUint16(6, 0x0800, true); /* flags: UTF-8 文件名 */
      dv.setUint16(8, 0, true); /* method 0 = store */
      dv.setUint16(10, 0, true); /* time */
      dv.setUint16(12, 0x21, true); /* date: 1980-01-01 */
      dv.setUint32(14, crc, true);
      dv.setUint32(18, data.length, true);
      dv.setUint32(22, data.length, true);
      dv.setUint16(26, name.length, true);
      dv.setUint16(28, 0, true);
      lh.set(name, 30);

      var ch = new Uint8Array(46 + name.length);
      var cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true); /* central directory */
      cv.setUint16(4, 20, true); /* version made by */
      cv.setUint16(6, 20, true); /* version needed */
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x21, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, name.length, true);
      cv.setUint16(30, 0, true); /* extra len */
      cv.setUint16(32, 0, true); /* comment len */
      cv.setUint16(34, 0, true); /* disk number */
      cv.setUint16(36, 0, true); /* internal attrs */
      cv.setUint32(38, 0, true); /* external attrs */
      cv.setUint32(42, offset, true); /* 本地头偏移，必须精确 */
      ch.set(name, 46);

      chunks.push(lh, data);
      central.push(ch);
      offset += lh.length + data.length;
    });

    var cdSize = 0;
    central.forEach(function (c) {
      chunks.push(c);
      cdSize += c.length;
    });

    var eocd = new Uint8Array(22);
    var ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    var all = chunks.concat([eocd]);
    var total = 0;
    all.forEach(function (b) {
      total += b.length;
    });
    var out = new Uint8Array(total);
    var p = 0;
    all.forEach(function (b) {
      out.set(b, p);
      p += b.length;
    });
    return out;
  }

  /* ---------------- XML 转义 ---------------- */
  var BAD_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;

  function xesc(s) {
    return String(s == null ? '' : s)
      .replace(BAD_XML, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function colName(n) {
    /* 1 → A, 27 → AA */
    var s = '';
    while (n > 0) {
      var m = (n - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  var CELL_MAX = 30000; /* Excel 上限 32767，留点余量 */

  /* cell: string | number | {v, s} */
  function cellXml(ref, cell) {
    if (cell === null || cell === undefined) return '';
    var v = cell;
    var s = 0;
    if (typeof cell === 'object') {
      v = cell.v;
      s = cell.s || 0;
      if (v === null || v === undefined || v === '') {
        /* 有样式就写一个空壳单元格：合并区/边框靠它撑住，
           不写的话那一格连边线都没有，表看起来是破的。 */
        return s ? '<c r="' + ref + '" s="' + s + '"/>' : '';
      }
    } else if (cell === '') {
      return '';
    }
    if (typeof v === 'number' && isFinite(v)) {
      return '<c r="' + ref + '"' + (s ? ' s="' + s + '"' : '') + '><v>' + v + '</v></c>';
    }
    var t = String(v);
    if (t.length > CELL_MAX) t = t.slice(0, CELL_MAX) + '…';
    return (
      '<c r="' + ref + '" t="inlineStr"' + (s ? ' s="' + s + '"' : '') +
      '><is><t xml:space="preserve">' + xesc(t) + '</t></is></c>'
    );
  }

  /* ---------------- 工作表 → XML ---------------- */
  /* sheet: { name, cols:[width…], rows:[[cell…]…], freeze:bool|number,
             merges:['A1:C1'…], rowH:{2:34…}, filter:'A4:C4', headH }
     样式索引（与 styles.xml 的 cellXfs 一一对应）：
       0 普通   1 表头（白字蓝底居中带框）   2 正文换行   3 大标题   4 灰色小字
       5 粗正文   6 元信息单行   7 数值右对齐   8 正文带框   9 标签列（粗体浅底带框）
       10 居中短值带框 */
  function sheetXml(sheet) {
    var rows = sheet.rows || [];
    var out = [];
    out.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>');
    out.push(
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    );
    out.push('<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
    out.push('<dimension ref="A1:' + colName(Math.max(1, maxCols(rows))) + Math.max(1, rows.length) + '"/>');
    out.push('<sheetViews><sheetView showGridLines="0" workbookViewId="0">');
    /* freeze 可以是 true（冻结首行）或具体行号（概览表头在第 4 行） */
    var fz = sheet.freeze === true ? 1 : sheet.freeze || 0;
    if (fz) {
      out.push('<pane ySplit="' + fz + '" topLeftCell="A' + (fz + 1) + '" activePane="bottomLeft" state="frozen"/>');
    }
    out.push('</sheetView></sheetViews>');
    out.push('<sheetFormatPr defaultRowHeight="18"/>');
    if (sheet.cols && sheet.cols.length) {
      out.push('<cols>');
      sheet.cols.forEach(function (w, i) {
        out.push('<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>');
      });
      out.push('</cols>');
    }
    out.push('<sheetData>');
    var rowH = sheet.rowH || {};
    rows.forEach(function (row, ri) {
      var r = ri + 1;
      var cells = [];
      (row || []).forEach(function (c, ci) {
        var x = cellXml(colName(ci + 1) + r, c);
        if (x) cells.push(x);
      });
      var h = '';
      if (rowH[r]) h = ' ht="' + rowH[r] + '" customHeight="1"';
      else if (ri === 0 && sheet.headH) h = ' ht="' + sheet.headH + '" customHeight="1"';
      if (!cells.length) {
        out.push('<row r="' + r + '"' + h + '/>');
        return;
      }
      out.push('<row r="' + r + '"' + h + '>' + cells.join('') + '</row>');
    });
    out.push('</sheetData>');
    /* 顺序按 schema：sheetData → autoFilter → mergeCells */
    if (sheet.filter) out.push('<autoFilter ref="' + sheet.filter + '"/>');
    if (sheet.merges && sheet.merges.length) {
      out.push('<mergeCells count="' + sheet.merges.length + '">');
      sheet.merges.forEach(function (m) {
        out.push('<mergeCell ref="' + m + '"/>');
      });
      out.push('</mergeCells>');
    }
    /* 打印纸张按"这张表自然多宽"选，不是一律 A4。
       Excel 的 1 字符宽 ≈ 7px @96dpi，换算成厘米后跟纸宽比：
       超过 A4 横向可用宽（27.2cm）还硬塞 fitToWidth=1，它会把整表缩到 47% ——
       11pt 中文缩成 5pt，纸上认不出字。宽表改 A3，缩到 68~93%，还能读。
       概览/定价/追问三张窄表仍是 A4 100%，不受影响。 */
    var naturalCm = (sheet.cols || []).reduce(function (a, w) { return a + w; }, 0) * 7 / 96 * 2.54;
    var paper = naturalCm > 29 ? 8 : 9; // 8 = A3，9 = A4
    out.push(
      '<printOptions horizontalCentered="1"/>' +
        '<pageMargins left="0.4" right="0.4" top="0.55" bottom="0.55" header="0.3" footer="0.3"/>' +
        '<pageSetup paperSize="' + paper + '" orientation="landscape" fitToWidth="1" fitToHeight="0"/>'
    );
    out.push('</worksheet>');
    return out.join('');
  }

  function maxCols(rows) {
    var n = 1;
    rows.forEach(function (r) {
      var c = 0;
      (r || []).forEach(function (x, i) {
        if (x !== null && x !== undefined && x !== '') c = i + 1;
      });
      if (c > n) n = c;
    });
    return n;
  }

  var STYLES =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    /* 字体一律用「微软雅黑」：原来写的是 Calibri，中文没有字形，落到宋体，
       而且 WPS/Excel 顶部字体框会显示 Calibri——一份中文报告的字体是英文名，
       第一个照面就不像认真做的。charset 134 让老版本也认 GB 字符集。 */
    '<fonts count="5">' +
    '<font><sz val="11"/><color rgb="FF10182B"/><name val="微软雅黑"/><charset val="134"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="微软雅黑"/><charset val="134"/></font>' +
    '<font><b/><sz val="16"/><color rgb="FF10182B"/><name val="微软雅黑"/><charset val="134"/></font>' +
    '<font><sz val="10"/><color rgb="FF6B7488"/><name val="微软雅黑"/><charset val="134"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FF10182B"/><name val="微软雅黑"/><charset val="134"/></font>' +
    '</fonts>' +
    '<fills count="4">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FF1B4DFF"/><bgColor indexed="64"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFEEF1F7"/><bgColor indexed="64"/></patternFill></fill>' +
    '</fills>' +
    '<borders count="3">' +
    '<border><left/><right/><top/><bottom/><diagonal/></border>' +
    '<border><left/><right/><top/><bottom style="thin"><color rgb="FFD8DFE9"/></bottom><diagonal/></border>' +
    '<border><left style="thin"><color rgb="FFD8DFE9"/></left><right style="thin"><color rgb="FFD8DFE9"/></right>' +
    '<top style="thin"><color rgb="FFD8DFE9"/></top><bottom style="thin"><color rgb="FFD8DFE9"/></bottom><diagonal/></border>' +
    '</borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="11">' +
    /* 0 普通 */
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    /* 1 表头：白字蓝底 + 四边框 + 居中 */
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">' +
    '<alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
    /* 2 正文（换行，无边框；老表用它） */
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1">' +
    '<alignment vertical="top" wrapText="1"/></xf>' +
    /* 3 大标题 */
    '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1">' +
    '<alignment vertical="center"/></xf>' +
    /* 4 灰色小字（换行） */
    '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1">' +
    '<alignment vertical="top" wrapText="1"/></xf>' +
    /* 5 粗正文（换行） */
    '<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1">' +
    '<alignment vertical="top" wrapText="1"/></xf>' +
    /* 6 元信息（合并后单行，垂直居中） */
    '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1">' +
    '<alignment vertical="center"/></xf>' +
    /* 7 数值右对齐 + 边框 */
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="2" xfId="0" applyBorder="1" applyAlignment="1">' +
    '<alignment horizontal="right" vertical="center"/></xf>' +
    /* 8 正文 + 四边细线（表格主体） */
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="2" xfId="0" applyBorder="1" applyAlignment="1">' +
    '<alignment vertical="top" wrapText="1"/></xf>' +
    /* 9 标签列：粗体 + 浅底 + 边框 */
    '<xf numFmtId="0" fontId="4" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">' +
    '<alignment vertical="top" wrapText="1"/></xf>' +
    /* 10 居中短值 + 边框（风险等级、已确认） */
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="2" xfId="0" applyBorder="1" applyAlignment="1">' +
    '<alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
    '</cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '<dxfs count="0"/><tableStyles count="0"/>' +
    '</styleSheet>';

  /* ---------------- 组装工作簿 ---------------- */
  function buildWorkbook(sheets) {
    var files = [];

    var overrides = sheets
      .map(function (s, i) {
        return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ' +
          'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
      })
      .join('');

    files.push({
      name: '[Content_Types].xml',
      str:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
        '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
        overrides +
        '</Types>'
    });

    files.push({
      name: '_rels/.rels',
      str:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
        '</Relationships>'
    });

    var sheetTags = sheets
      .map(function (s, i) {
        return '<sheet name="' + xesc(String(s.name).slice(0, 31)) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>';
      })
      .join('');

    /* 每页重复表头（Print_Titles）。合规清单 58 条规则纵向必定跨页，
       不设这个，第 2 页开始就是一堆没有列名的数字。
       definedNames 在 workbook.xml 里必须排在 <sheets> 之后（schema 顺序），
       漏了顺序 Excel 会报"文件已损坏"。 */
    var titleDefs = sheets
      .map(function (s, i) {
        if (s.freeze !== true) return '';
        var nm = "'" + String(s.name).replace(/'/g, "''") + "'";
        return '<definedName name="_xlnm.Print_Titles" localSheetId="' + i + '">' + nm + '!$1:$1</definedName>';
      })
      .filter(Boolean)
      .join('');

    files.push({
      name: 'xl/workbook.xml',
      str:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<workbookPr/>' +
        '<sheets>' + sheetTags + '</sheets>' +
        (titleDefs ? '<definedNames>' + titleDefs + '</definedNames>' : '') +
        '</workbook>'
    });

    var relTags = sheets
      .map(function (s, i) {
        return '<Relationship Id="rId' + (i + 1) + '" ' +
          'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" ' +
          'Target="worksheets/sheet' + (i + 1) + '.xml"/>';
      })
      .join('');
    files.push({
      name: 'xl/_rels/workbook.xml.rels',
      str:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        relTags +
        '<Relationship Id="rId' + (sheets.length + 1) + '" ' +
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '</Relationships>'
    });

    files.push({ name: 'xl/styles.xml', str: STYLES });

    sheets.forEach(function (s, i) {
      files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', str: sheetXml(s) });
    });

    var now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    files.push({
      name: 'docProps/core.xml',
      str:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
        'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
        'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
        '<dc:title>出海预检报告</dc:title>' +
        '<dc:creator>TradeScope AI</dc:creator>' +
        '<cp:lastModifiedBy>TradeScope AI</cp:lastModifiedBy>' +
        '<dcterms:created xsi:type="dcterms:W3CDTF">' + now + '</dcterms:created>' +
        '<dcterms:modified xsi:type="dcterms:W3CDTF">' + now + '</dcterms:modified>' +
        '</cp:coreProperties>'
    });

    files.push({
      name: 'docProps/app.xml',
      str:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" ' +
        'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
        '<Application>TradeScope AI</Application>' +
        '</Properties>'
    });

    return zipStore(files);
  }

  /* ---------------- 报告 → 六个工作表 ---------------- */
  function n2(v) {
    return typeof v === 'number' && isFinite(v) ? v : null;
  }

  function joinLines(list) {
    return (list || []).join('\n');
  }

  function marketNames(record) {
    var D = TS.DATA;
    return (record.targetMarkets || [])
      .map(function (c) {
        var m = D.marketByCode(c);
        return m ? m.zh : c;
      })
      .join(' / ');
  }

  /* 估算一段文本在给定列宽里占几行：中日韩字符按 2 个字符宽算。 */
  function estLines(text, width) {
    var units = 0;
    for (var i = 0; i < text.length; i++) units += text.charCodeAt(i) > 255 ? 2 : 1;
    var per = Math.max(4, width - 1);
    return Math.max(1, Math.ceil(units / per));
  }

  /* 给没显式指定行高的行算出高度。
     为什么必须算：WPS 打开时不会替「自动换行」的行重算高度——实测概览第 2 行
     的长串被压成一行高，文字直接压到下一行上。算低了会截字，所以宁高不低。 */
  function applyHeights(sheet) {
    var widths = sheet.cols || [];
    var h = sheet.rowH || {};
    (sheet.rows || []).forEach(function (row, i) {
      var r = i + 1;
      if (h[r]) return;
      if (i === 0 && sheet.headH) return;
      var need = 1;
      (row || []).forEach(function (c, ci) {
        if (!c) return;
        var v = typeof c === 'object' ? c.v : c;
        if (v === null || v === undefined || v === '') return;
        var n = estLines(String(v), widths[ci] || 10);
        if (n > need) need = n;
      });
      /* 一行按 20px 算（11pt 中文字大约就是这么高），比按 17px 算多留一点余量：
         算矮了文字会被截掉，算高了只是多一行空白——截字是硬伤，空白不是。 */
      if (need > 1) h[r] = Math.min(200, need * 20 + 6);
    });
    sheet.rowH = h;
    return sheet;
  }

  /* 组装成「工作表数据」，与字节生成分开：这样测试可以直接看内容，不用解包。 */
  function sheetsFor(record, opts) {
    var D = TS.DATA;
    var o = opts || {};
    var p = record.product || {};
    var r = record.result || {};
    var score = r.score || {};
    var cat = D.catById(p.category);
    var tone = p.tone ? D.toneById(p.tone) : null;
    var ASOF = D.REF_ASOF || '';
    var H = function (t) {
      return { v: t, s: 1 };
    };
    var T = function (t) {
      return { v: t, s: 3 };
    };
    var M = function (t) {
      return { v: t, s: 4 };
    };
    /* 正文带四边细线：之前正文没有边框，整张表看起来是"一堆字"，
       不像一份能交出去的表。 */
    var W = function (t) {
      return { v: t, s: 8 };
    };
    var B = function (t) {
      return { v: t, s: 9 };
    };
    /* 数值右对齐（数字一列左对齐，读起来对不上位） */
    var N = function (v) {
      return { v: v, s: 7 };
    };
    /* 短值居中（风险等级、已确认、序号） */
    var C = function (t) {
      return { v: t, s: 10 };
    };

    var sheets = [];

    /* ---- 1. 概览 ---- */
    var items = (r.compliance && r.compliance.items) || [];
    var high = items.filter(function (i) {
      return i.risk === 'high';
    }).length;
    var done = items.filter(function (i) {
      return i.resolved;
    }).length;

    var ov = [];
    var ovMerges = [];
    ov.push([T('TradeScope AI · 商品出海预检报告')]);
    ovMerges.push('A1:C1');
    var META = D.RULES_META || {};
    var snap = r.rules || {};
    ov.push([M('生成时间 ' + (o.time || '') + '　·　引擎 rules-v1' + (r.ai && r.ai.total ? ' + ai-v1' : '') +
      '　·　规则库 ' + (snap.ver || META.ver || '') + '（' + (snap.asof || META.asof || '') + ' 核验）')]);
    /* 这一行必须合并并给定行高：原来它躺在 18 字宽的 A 列里，开了自动换行，
       于是「生成时间…」被折成四行、行高又只有一行，文字压到第 3 行上。 */
    ovMerges.push('A2:C2');
    ov.push([]);
    ov.push([H('项目'), H('内容'), H('说明')]);
    function kv(k, v, note, cell) {
      if (v === '' || v === null || v === undefined) return;
      ov.push([B(k), cell || W(v), W(note || '')]);
    }
    kv('商品名称', p.name || '');
    kv('规则库',
      (snap.ver || META.ver || '') + '（' + (snap.asof || META.asof || '') + ' 核验）',
      '复审到期 ' + (snap.reviewBy || (D.reviewDue ? D.reviewDue() : '') || '—') + '，到期该整库复核');
    kv('品类', cat.zh + ' / ' + cat.en);
    kv('品牌', p.brand || '');
    kv('材质', p.material || '');
    kv('颜色', p.color || '');
    if (p.dimensions && (p.dimensions.l || p.dimensions.w || p.dimensions.h)) {
      kv(
        '尺寸',
        [p.dimensions.l, p.dimensions.w, p.dimensions.h].filter(Boolean).join(' × ') + ' ' + (p.dimensions.unit || 'cm')
      );
    }
    if (p.weight && p.weight.value) kv('重量', p.weight.value + ' ' + (p.weight.unit || 'kg'));
    if (p.cost && p.cost.value) kv('采购成本', p.cost.value + ' ' + (p.cost.currency || 'CNY'), '来自你的填写，不是行情');
    kv('目标市场', marketNames(record));
    kv('品牌调性', tone ? tone.zh : '未指定（v2 之前的记录）', tone ? tone.oneLine : '');
    /* 分数写成真数字并右对齐：写「60.6 / 100」是文本，排序、求和、做图都用不了，
       评审如果拉一下那一列，看到的是"没法用"。 */
    kv('综合评分', n2(score.total) === null ? '' : score.total, '满分 100', n2(score.total) === null ? null : N(score.total));
    kv('结论', score.verdict ? score.verdict.label : '', score.verdict ? score.verdict.desc : '');
    (score.parts || []).forEach(function (x) {
      /* 「满分 X」放说明列，不塞进项目名：塞进去会让标签折成两行，
         第一列就参差不齐了。 */
      kv(x.label, x.score, '满分 ' + x.max + (x.note ? '　' + x.note : ''), N(x.score));
    });
    kv('合规义务', '共 ' + items.length + ' 项', '高风险 ' + high + ' 项 · 已确认 ' + done + ' 项');
    ov.push([]);
    ov.push([M('本报告由规则引擎生成，是出海前的信息整理与风险预检：不是法律意见、不是产品认证、不是市场调研。' +
      '法规会修订，最终以各条所附官方链接的原文为准。')]);
    var discRow = ov.length;
    ovMerges.push('A' + discRow + ':C' + discRow);
    var ovRowH = { 1: 40, 2: 22, 3: 8, 4: 24 };
    ovRowH[discRow] = 46;
    sheets.push({
      name: '概览',
      freeze: 4,
      cols: [26, 54, 52],
      headH: 24,
      rowH: ovRowH,
      merges: ovMerges,
      rows: ov
    });

    /* ---- 2. 合规清单 ---- */
    var rows = [[H('市场'), H('合规义务'), H('风险'), H('证据'), H('依据'), H('生效日期'), H('条目核验日'),
      H('官方发布机关'), H('官方链接'), H('链接状态'), H('已确认'), H('你要做的事'), H('说明')]];
    items.forEach(function (it) {
      var mk = it.market === '*' ? '跨市场' : (D.marketByCode(it.market) || {}).zh || it.market;
      var ref = it.ref || null;
      rows.push([
        W(mk),
        W(it.title),
        C(it.risk === 'high' ? '高' : it.risk === 'mid' ? '中' : '低'),
        C((D.EVIDENCE[it.level] || {}).label || it.level),
        W(it.cite || ''),
        /* 生效日期留空就是留空：Excel 里写「未结构化」比写一个猜的日期诚实，
           也比空单元格清楚——空单元格会被当成漏填。 */
        W(it.eff && it.eff.from ? D.effText(it.eff) : '未结构化（以原文为准）'),
        W(it.asof || ''),
        W(ref ? ref.org : '未附（本条目还没有核实到官方出处）'),
        W(ref ? ref.url : ''),
        W(
          ref
            ? ref.check === 'ok'
              ? '已实测可访问'
              : ref.check === 'bot-blocked'
                ? '站点拒绝自动核验，人工可开'
                : '官方文本门户，按文号检索'
            : '缺失'
        ),
        C(it.resolved ? '已确认' : '未确认'),
        W(it.action || ''),
        W(it.detail || '')
      ]);
    });
    sheets.push({
      name: '合规清单',
      freeze: true,
      /* 13 列总宽压到 282 字符 ≈ 52cm：A3 横向可用 39.4cm，缩放 75%（11pt→8.3pt）。
         原来 311 字符打 A3 只剩 7.5pt，纸上认字吃力。收窄的都是在换行的长文本列
         （官方链接 / 你要做的事 / 说明），行会变高、页数多一点，但字能看清。 */
      cols: [9, 27, 6, 8, 24, 16, 12, 24, 40, 16, 8, 42, 50],
      headH: 24,
      filter: 'A1:M1',
      rows: rows
    });

    /* ---- 3. 市场适配 ---- */
    var mk2 = [[H('市场'), H('适配分'), H('消费场景'), H('需求信号与信息缺口'), H('竞争环境'), H('硬门槛（高风险）'), H('改进建议')]];
    (r.markets || []).forEach(function (m) {
      mk2.push([
        W(m.name + ' / ' + m.nameEn),
        n2(m.fit) === null ? '' : C(m.fit + ' / 5'),
        W(joinLines((m.scenes || []).map(function (s) { return '· ' + s.t + '：' + s.d + '（' + ((D.EVIDENCE[s.level] || {}).label || '') + '）'; }))),
        W(joinLines((m.demand || []).map(function (s) { return '· ' + s.t + '：' + s.d + '（' + ((D.EVIDENCE[s.level] || {}).label || '') + '）'; }))),
        W(joinLines((m.competition || []).map(function (s) { return '· ' + s.t + '：' + s.d; }))),
        W(joinLines((m.gates || []).map(function (g) { return '· ' + g.title + (g.cite ? '（' + g.cite + '）' : ''); }))),
        W(joinLines((m.improvements || []).map(function (x) { return '· ' + x; })))
      ]);
    });
    sheets.push({ name: '市场适配', freeze: true, cols: [16, 8, 44, 44, 40, 34, 44], headH: 24, filter: 'A1:G1', rows: mk2 });

    /* ---- 4. 本地化文案 ---- */
    var lz = [[H('市场'), H('语言'), H('品牌调性'), H('模型标题'), H('模型卖点'), H('模型描述'), H('关键词'), H('调性命中'), H('标题骨架（规则生成）'), H('待补/复核')]];
    (r.markets || []).forEach(function (m) {
      var ai = r.ai && r.ai.markets ? r.ai.markets[m.code] : null;
      var d = ai && ai.l10n ? ai.l10n : null;
      var bt = m.localization && m.localization.brandTone;
      lz.push([
        W(m.name),
        W(m.localization ? m.localization.langZh : ''),
        W(bt ? bt.zh : '未指定'),
        W(d ? d.title : '（未生成）'),
        W(d ? joinLines((d.bullets || []).map(function (x) { return '· ' + x; })) : ''),
        W(d ? d.description : ''),
        W(d ? (d.keywords || []).join(' / ') : ''),
        C(ai && ai.toneId ? (ai.toneHits || 0) + ' 个词' : '—'),
        W(m.localization ? m.localization.draft : ''),
        W(d ? joinLines(d.notes || []) : '')
      ]);
    });
    sheets.push({ name: '本地化文案', freeze: true, cols: [12, 14, 14, 42, 42, 48, 26, 11, 42, 30], headH: 24, filter: 'A1:J1', rows: lz });

    /* ---- 5. 定价测算 ---- */
    var pr = o.pricing || null;
    var pz = [];
    var pzMerges = [];
    pz.push([H('输入项'), H('你填的值'), H('说明')]);
    pz.push([W('采购成本（单件）'), N(p.cost && p.cost.value ? p.cost.value + ' ' + (p.cost.currency || 'CNY') : '未填写'), W('来自商品信息，不是行情')]);
    (o.priceInputs || []).forEach(function (f) {
      pz.push([W(f.label), N(f.value), W(f.note || '')]);
    });
    pz.push([]);
    if (pr && pr.ok) {
      pz.push([H('结果'), H('数值'), H('说明')]);
      pz.push([W('建议最低零售价'), N(pr.price.toFixed(2)), W('币种与采购成本一致')]);
      (pr.breakdown || []).forEach(function (b) {
        pz.push([W(b.k), N(b.v.toFixed(2)), W('')]);
      });
      pz.push([]);
      pz.push([M(pr.formula)]);
      pzMerges.push('A' + pz.length + ':C' + pz.length);
    } else {
      pz.push([M(pr ? pr.message : '还没填够，无法测算。')]);
      pzMerges.push('A' + pz.length + ':C' + pz.length);
    }
    pz.push([]);
    pz.push([M('这是算术，不是行情预测：汇率、关税率、平台费率、退货率都必须由你按实际情况替换。')]);
    pzMerges.push('A' + pz.length + ':C' + pz.length);
    sheets.push({ name: '定价测算', freeze: false, cols: [26, 18, 52], headH: 24, merges: pzMerges, rows: pz });

    /* ---- 6. 追问记录 ---- */
    var qa = (r.qa && typeof r.qa === 'object') ? r.qa : {};
    var qz = [[H('模块'), H('序号'), H('角色'), H('内容'), H('时间')]];
    Object.keys(qa).forEach(function (scope) {
      (qa[scope] || []).forEach(function (m, i) {
        qz.push([
          W(scopeLabel(scope)),
          C(i + 1),
          C(m.r === 'u' ? '你问' : '模型答'),
          W(m.t),
          W(m.at || '')
        ]);
      });
    });
    if (qz.length === 1) qz.push([W('（这次没有追问）')]);
    sheets.push({ name: '追问记录', freeze: true, cols: [22, 6, 9, 96, 18], headH: 24, filter: 'A1:E1', rows: qz });

    /* ---- 7. 问题反馈（只在真有反馈时出这张表） ----
     * 不出的理由：一张空表会让人以为功能坏了。反馈是例外路径，
     * 大部分人一辈子不会点它——所以「没有」就该看不见。 */
    var fbMap = record.fb && typeof record.fb === 'object' ? record.fb : {};
    var fbKeys = Object.keys(fbMap);
    if (fbKeys.length) {
      var REASON_ZH = { unsure: '不适合我的商品', stale: '这条已经变了', missing: '漏了关键要求', dead: '链接打不开' };
      var titleOf = {};
      (items || []).forEach(function (it) { titleOf[it.id] = it; });
      var fz = [[H('市场'), H('合规义务'), H('问题分类'), H('你的补充'), H('反映时间'), H('当时的规则库版本')]];
      fbKeys.forEach(function (k) {
        var f = fbMap[k] || {};
        var it = titleOf[k];
        fz.push([
          /* 这里原来用的是 T（大标题样式，16pt 粗体）——表格单元格套标题字体，
             一行就被撑成两倍高。换成和其他表一致的正文样式。 */
          W(it ? (it.market === '*' ? '跨市场' : (D.marketByCode(it.market) || {}).zh || it.market) : (String(k).split('_')[0] || '')),
          W(it ? it.title : String(k)),
          C(REASON_ZH[f.r] || '未分类'),
          W(f.note || ''),
          W(f.at || ''),
          W(f.ver || '未记录')
        ]);
      });
      sheets.push({ name: '问题反馈', freeze: true, cols: [12, 40, 18, 70, 18, 20], headH: 24, rows: fz });
    }

    sheets.forEach(applyHeights);
    return sheets;
  }

  /* 追问的 scope 键在表格里要能看懂：market:DE → 02 市场 · 德国 */
  function scopeLabel(key) {
    var D = TS.DATA;
    var parts = String(key).split(':');
    var code = parts[1] || '';
    var mk = code ? D.marketByCode(code) : null;
    var name = mk ? ' · ' + mk.zh : '';
    var map = {
      product: '01 商品识别',
      market: '02 市场适配' + name,
      l10n: '03 本地化文案' + name,
      compliance: '04 合规预检',
      pricing: '05 定价测算',
      verdict: '06 评分与下一步'
    };
    return map[parts[0]] || key;
  }

  function stamp() {
    var d = new Date();
    var p = function (n) {
      return n < 10 ? '0' + n : '' + n;
    };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
  }

  function safeName(s) {
    return String(s || '商品')
      .replace(/[\\/:*?"<>|\r\n]+/g, '')
      .slice(0, 40) || '商品';
  }

  function build(record, opts) {
    var o = opts || {};
    var sheets = sheetsFor(record, o);
    var bytes = buildWorkbook(sheets);
    var blob = new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    return {
      blob: blob,
      bytes: bytes,
      name: safeName(record.product && record.product.name) + '-出海预检报告-' + stamp() + '.xlsx',
      sheets: sheets
    };
  }

  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      try {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } catch (e) {}
    }, 1200);
  }

  TS.xlsx = {
    build: build,
    sheetsFor: sheetsFor,
    run: function (record, opts) {
      var out = build(record, opts);
      download(out.blob, out.name);
      return out;
    },
    _zip: zipStore,
    _crc: crc32,
    _xml: sheetXml,
    _col: colName
  };
})(window.TS);
