/* Base64 · URL 코덱 — 순수 변환 로직 (DOM 의존 0).
   브라우저에서는 <script src="calc.js"> 로 먼저 불러 `Base64UrlCore` 전역을 만들고,
   Node 에서는 require('./calc.js') 로 그대로 테스트한다(외부 의존성 없음).

   100% 브라우저 로컬 처리. 서버 전송·외부 라이브러리·쿠키·브라우저 저장소 없음.

   - Base64 (RFC 4648 §4): 표준 알파벳 A–Z a–z 0–9 + /, 패딩 = 옵션, 76자 줄바꿈(MIME) 옵션.
   - Base64URL (RFC 4648 §5 / JWT): - _ 알파벳, 패딩 = 기본 생략(옵션으로 포함).
   - URL 인코딩 (RFC 3986 / WHATWG): encodeURIComponent(값 하나) · encodeURI(전체 URL) ·
     application/x-www-form-urlencoded(폼 방식, 공백 + ↔ %20 옵션).
   - 텍스트 ↔ 바이트는 TextEncoder / TextDecoder('utf-8', { fatal: true }) 와 Uint8Array 로 처리.
   - 오류 진단: Base64 길이·문자·패딩 오류(정확한 줄·칸·문자), 표준↔URL 문자표 혼용 힌트,
     깨진 UTF-8 바이트(0-based 바이트 오프셋·이유·원문 위치), 잘못된 %HH 시퀀스(위치),
     짝 없는 서로게이트 경고. 결과에는 이중 인코딩(%25XX) 감지 경고와
     UTF-8 바이트 헥사 미리보기(64바이트까지)·원본→결과 크기 변화율이 들어간다.
   - Base64 는 암호화가 아니다 — 경고 배너는 화면(index.html)에 있다.
   - 입력 상한: 200,000자(MAX_CHARS). 넘으면 { error: 'TOO_LARGE' }. */
var Base64UrlCore = (function () {
  'use strict';

  var MAX_CHARS = 200000; /* 입력 상한(문자 수) */
  var HEX_PREVIEW_MAX = 64; /* 헥사 미리보기 최대 바이트 */
  var B64_STD = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var B64_URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

  /* 문자 → 6비트 값 빠른 조회 표 */
  var B64_STD_VAL = buildTable(B64_STD);
  var B64_URL_VAL = buildTable(B64_URL);

  /* WHATWG encodeURIComponent / encodeURI 가 이스케이프하지 않는 문자 집합 */
  var COMPONENT_KEEP = /^[A-Za-z0-9\-_.!~*'()]$/;
  var URI_KEEP = /^[A-Za-z0-9;,/?:@&=+$\-_.!~*'()#]$/;
  /* application/x-www-form-urlencoded 가 이스케이프하지 않는 문자(공백은 + 또는 %20) */
  var FORM_KEEP = /^[A-Za-z0-9*\-._]$/;
  /* decodeURI 가 퍼센트 인코딩 그대로 남기는 예약 문자 */
  var URI_RESERVED = ';/?:@&=+$,#';

  function buildTable(alphabet) {
    var t = new Int16Array(128);
    for (var i = 0; i < 128; i++) t[i] = -1;
    for (var j = 0; j < alphabet.length; j++) t[alphabet.charCodeAt(j)] = j;
    return t;
  }

  /* ── 공통 도우미 ───────────────────────────────────────────────── */

  function fmtNumber(n) {
    var s = String(n);
    return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function hexByte(b) {
    var s = b.toString(16).toUpperCase();
    return s.length < 2 ? '0' + s : s;
  }

  function isHexChar(ch) {
    return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
  }

  function utf8Encode(text) {
    return new TextEncoder().encode(text);
  }

  function utf8DecodeFatal(bytes) {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }

  function utf8ByteLength(text) {
    return utf8Encode(text).length;
  }

  /* 줄·칸 계산(1부터). index 는 UTF-16 코드 단위 위치. */
  function locate(text, index) {
    var idx = Math.max(0, Math.min(index, text.length));
    var line = 1;
    var lastNl = -1;
    for (var i = 0; i < idx && i < text.length; i++) {
      if (text.charCodeAt(i) === 10) {
        line++;
        lastNl = i;
      }
    }
    return { position: idx + 1, line: line, column: idx - lastNl };
  }

  /* 짝 없는 서로게이트(UTF-16 반쪽) 위치. 없으면 -1. */
  function findLoneSurrogate(text) {
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF) {
        var n = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
        if (n >= 0xDC00 && n <= 0xDFFF) {
          i++;
          continue;
        }
        return i;
      }
      if (c >= 0xDC00 && c <= 0xDFFF) return i;
    }
    return -1;
  }

  function describeChar(ch) {
    if (ch === ' ') return '" " (공백)';
    if (ch === '\n') return '"\\n" (줄바꿈)';
    if (ch === '\r') return '"\\r" (캐리지 리턴)';
    if (ch === '\t') return '"\\t" (탭)';
    var code = ch.charCodeAt(0);
    if (code < 0x20 || code === 0x7F) return '"\\u' + ('0000' + code.toString(16)).slice(-4) + '"';
    return '"' + ch + '"';
  }

  function makeError(code, title, message, extra) {
    var e = { code: code, title: title, message: message };
    if (extra) {
      for (var k in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, k)) e[k] = extra[k];
      }
    }
    return e;
  }

  function normalizeOptions(o) {
    o = o || {};
    var v = o.urlVariant;
    if (v !== 'uri' && v !== 'form') v = 'component';
    return {
      padding: o.padding !== false, /* Base64 표준: 패딩 기본 포함 */
      wrap76: !!o.wrap76, /* Base64 표준: 76자 줄바꿈 */
      urlPadding: !!o.urlPadding, /* Base64URL: 패딩 기본 생략 */
      ignoreWhitespace: o.ignoreWhitespace !== false, /* 디코딩 시 공백·개행 무시 기본 켬 */
      urlVariant: v,
      plusSpace: o.plusSpace !== false /* 폼 방식: 공백 + 기본 켬 */
    };
  }

  /* ── UTF-8 검증 ────────────────────────────────────────────────── */

  /* 유효하면 { ok:true }, 아니면 첫 오류 바이트 정보.
     UTF-8 규칙(과잉 인코딩·서로게이트·최대 U+10FFFF)을 직접 검사해 오프셋을 정확히 짚는다. */
  function validateUtf8(bytes) {
    var i = 0;
    var n = bytes.length;
    while (i < n) {
      var b0 = bytes[i];
      if (b0 < 0x80) {
        i++;
        continue;
      }
      var need = 0;
      var min = 0x80;
      var max = 0xBF;
      if (b0 >= 0xC2 && b0 <= 0xDF) {
        need = 1;
      } else if (b0 === 0xE0) {
        need = 2;
        min = 0xA0;
      } else if (b0 >= 0xE1 && b0 <= 0xEC) {
        need = 2;
      } else if (b0 === 0xED) {
        need = 2;
        max = 0x9F;
      } else if (b0 >= 0xEE && b0 <= 0xEF) {
        need = 2;
      } else if (b0 === 0xF0) {
        need = 3;
        min = 0x90;
      } else if (b0 >= 0xF1 && b0 <= 0xF3) {
        need = 3;
      } else if (b0 === 0xF4) {
        need = 3;
        max = 0x8F;
      } else {
        return { ok: false, offset: i, byte: b0, reason: 'first', length: 0 };
      }
      for (var k = 1; k <= need; k++) {
        if (i + k >= n) {
          return { ok: false, offset: i, byte: b0, reason: 'truncated', length: need + 1, at: k };
        }
        var bk = bytes[i + k];
        var lo = k === 1 ? min : 0x80;
        var hi = k === 1 ? max : 0xBF;
        if (bk < lo || bk > hi) {
          return {
            ok: false, offset: i, byte: b0, reason: 'continuation',
            length: need + 1, at: k, badByte: bk
          };
        }
      }
      i += need + 1;
    }
    return { ok: true };
  }

  function utf8FailureMessage(v, lead) {
    if (v.reason === 'first') {
      return lead + ' 디코딩한 ' + fmtNumber(v.offset + 1) + '번째 바이트 ' + hexByte(v.byte) +
        '는 UTF-8 문자의 시작 바이트로 올 수 없습니다.';
    }
    if (v.reason === 'truncated') {
      return lead + ' 디코딩한 ' + fmtNumber(v.offset + 1) + '번째 바이트 ' + hexByte(v.byte) +
        '에서 시작한 ' + v.length + '바이트 문자가 ' + (v.at + 1) + '번째 바이트에서 중간에 끊겼습니다.';
    }
    return lead + ' 디코딩한 ' + fmtNumber(v.offset + 1) + '번째 바이트 ' + hexByte(v.byte) +
      '에서 시작한 ' + v.length + '바이트 문자의 ' + (v.at + 1) + '번째 바이트 ' + hexByte(v.badByte) +
      '가 UTF-8 연속 바이트 범위(80–BF, 첫 바이트는 문자별 제한)에 있지 않습니다.';
  }

  function hexPreviewOf(bytes) {
    var total = bytes.length;
    var shown = Math.min(total, HEX_PREVIEW_MAX);
    var parts = [];
    for (var i = 0; i < shown; i++) parts.push(hexByte(bytes[i]));
    return {
      totalBytes: total,
      shownBytes: shown,
      truncated: total > shown,
      hex: parts.join(' ')
    };
  }

  /* ── Base64 바이트 변환 ─────────────────────────────────────────── */

  function bytesToBase64(bytes, opts) {
    opts = opts || {};
    var alphabet = opts.urlSafe ? B64_URL : B64_STD;
    var padding = opts.padding !== false;
    var out = '';
    var len = bytes.length;
    for (var i = 0; i < len; i += 3) {
      var b0 = bytes[i];
      var has1 = i + 1 < len;
      var has2 = i + 2 < len;
      var b1 = has1 ? bytes[i + 1] : 0;
      var b2 = has2 ? bytes[i + 2] : 0;
      out += alphabet.charAt(b0 >> 2);
      out += alphabet.charAt(((b0 & 3) << 4) | (b1 >> 4));
      if (has1) out += alphabet.charAt(((b1 & 15) << 2) | (b2 >> 6));
      else if (padding) out += '=';
      if (has2) out += alphabet.charAt(b2 & 63);
      else if (padding) out += '=';
    }
    return out;
  }

  function wrap76(str) {
    if (str.length <= 76) return str;
    var parts = [];
    for (var i = 0; i < str.length; i += 76) parts.push(str.slice(i, i + 76));
    return parts.join('\n');
  }

  /* Base64 문자열 → 바이트. 실패 시 { ok:false, error }. 성공 시 { ok:true, bytes, origins, warnings }. */
  function base64ToBytes(text, opts) {
    opts = opts || {};
    var urlSafe = !!opts.urlSafe;
    var ignoreWs = opts.ignoreWhitespace !== false;
    var table = urlSafe ? B64_URL_VAL : B64_STD_VAL;
    var alphabet = urlSafe ? B64_URL : B64_STD;
    if (typeof text !== 'string') text = text == null ? '' : String(text);
    if (text.length > MAX_CHARS) {
      return {
        ok: false,
        error: makeError('TOO_LARGE', '입력 상한 초과 — 변환을 중단했습니다',
          '입력이 너무 큽니다. 최대 ' + fmtNumber(MAX_CHARS) + '자까지 변환할 수 있습니다 (현재 ' +
          fmtNumber(text.length) + '자). 나눠서 변환해 주세요.',
          { hint: '긴 문자열은 필요한 부분만 잘라서 변환해 보세요.' })
      };
    }

    var clean = []; /* { ch, idx } — 공백을 제외한 문자와 원문 위치 */
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (/\s/.test(ch)) {
        if (ignoreWs) continue;
        var lw = locate(text, i);
        return {
          ok: false,
          error: makeError('INVALID_CHAR', 'Base64 문자 오류 — ' + lw.line + '번째 줄 ' + lw.column + '번째 칸',
            '공백·줄바꿈 문자 ' + describeChar(ch) + '가 ' + lw.line + '번째 줄 ' + lw.column +
            '번째 칸(전체 ' + fmtNumber(lw.position) + '번째)에 있습니다. 공백·개행 무시 옵션이 꺼져 있습니다.',
            {
              position: lw.position, line: lw.line, column: lw.column, char: ch, charCode: text.charCodeAt(i),
              hintCode: 'WHITESPACE_OFF',
              hint: '옵션의 "디코딩 시 공백·개행 무시"를 켜면 공백과 줄바꿈을 자동으로 건너뜁니다.'
            })
        };
      }
      if (ch === '=') {
        clean.push({ ch: ch, idx: i });
        continue;
      }
      var code = text.charCodeAt(i);
      var val = code < 128 ? table[code] : -1;
      if (val < 0) {
        var loc = locate(text, i);
        var hint = '';
        var hintCode = 'INVALID_CHAR';
        var suggestedMode = null;
        if (!urlSafe && (ch === '-' || ch === '_')) {
          hintCode = 'ALPHABET_URL';
          suggestedMode = 'base64url';
          hint = 'Base64URL(RFC 4648 §5 · JWT)에서 쓰는 문자입니다. 변환 방식을 Base64URL로 바꾸거나, ' +
            ch + '를 ' + (ch === '-' ? '+' : '/') + '로 바꿔 보세요.';
        } else if (urlSafe && (ch === '+' || ch === '/')) {
          hintCode = 'ALPHABET_STD';
          suggestedMode = 'base64';
          hint = '표준 Base64(RFC 4648 §4)에서 쓰는 문자입니다. 변환 방식을 Base64로 바꾸거나, ' +
            ch + '를 ' + (ch === '+' ? '-' : '_') + '로 바꿔 보세요.';
        } else if (ch === '%') {
          hintCode = 'PERCENT_LOOKS_URL';
          hint = 'URL 인코딩된 문자열처럼 보입니다. URL 디코딩을 먼저 한 뒤 Base64를 디코딩해 보세요.';
        } else if (/[\uAC00-\uD7A3]/.test(ch)) {
          hintCode = 'NON_ASCII';
          hint = '한글이 그대로 들어 있습니다. Base64는 ASCII 문자만 쓰므로, 원문이 아니라 인코딩된 문자열을 붙여넣었는지 확인하세요.';
        } else {
          hint = 'Base64 알파벳은 A–Z, a–z, 0–9' + (urlSafe ? ', -, _' : ', +, /') +
            '이며 패딩 =는 맨 끝에만 올 수 있습니다.';
        }
        return {
          ok: false,
          error: makeError('INVALID_CHAR', 'Base64 문자 오류 — ' + loc.line + '번째 줄 ' + loc.column + '번째 칸',
            'Base64 알파벳에 없는 문자 ' + describeChar(ch) + '가 ' + loc.line + '번째 줄 ' + loc.column +
            '번째 칸(전체 ' + fmtNumber(loc.position) + '번째)에 있습니다.',
            {
              position: loc.position, line: loc.line, column: loc.column, char: ch,
              charCode: text.charCodeAt(i), hintCode: hintCode, suggestedMode: suggestedMode, hint: hint
            })
        };
      }
      clean.push({ ch: ch, idx: i });
    }

    if (clean.length === 0) {
      return { ok: true, bytes: new Uint8Array(0), origins: [], warnings: [] };
    }

    /* 패딩(=) 검사: 맨 끝에만, 최대 2개 */
    var padStart = -1;
    for (var p = 0; p < clean.length; p++) {
      if (clean[p].ch === '=') {
        padStart = p;
        break;
      }
    }
    var padCount = 0;
    if (padStart !== -1) {
      for (var q = padStart; q < clean.length; q++) {
        if (clean[q].ch !== '=') {
          var lp = locate(text, clean[q].idx);
          return {
            ok: false,
            error: makeError('INVALID_PADDING', 'Base64 패딩(=) 오류 — ' + lp.line + '번째 줄 ' + lp.column + '번째 칸',
              '패딩(=)은 문자열 맨 끝에만 올 수 있는데 ' + lp.line + '번째 줄 ' + lp.column +
              '번째 칸에 다른 문자 ' + describeChar(clean[q].ch) + '가 더 있습니다.',
              {
                position: lp.position, line: lp.line, column: lp.column, char: clean[q].ch,
                hint: '문자열 중간의 =를 지우고 다시 디코딩해 보세요.'
              })
          };
        }
        padCount++;
      }
      if (padCount > 2) {
        var l3 = locate(text, clean[padStart + 2].idx);
        return {
          ok: false,
          error: makeError('INVALID_PADDING', 'Base64 패딩(=) 오류 — ' + l3.line + '번째 줄 ' + l3.column + '번째 칸',
            '패딩(=)이 ' + padCount + '개입니다 — Base64 패딩은 최대 2개까지만 올 수 있습니다.',
            {
              position: l3.position, line: l3.line, column: l3.column, char: '=',
              hint: '끝의 =를 0~2개로 줄여 보세요.'
            })
        };
      }
    }

    var dataLen = clean.length - padCount;
    var endLoc = locate(text, clean[clean.length - 1].idx);
    if (clean.length % 4 !== 0) {
      if (padCount > 0) {
        return {
          ok: false,
          error: makeError('INVALID_LENGTH', 'Base64 길이 오류 — ' + endLoc.line + '번째 줄 ' + endLoc.column + '번째 칸',
            '패딩(=)이 있을 때는 전체 길이가 4의 배수여야 합니다 — 지금은 ' + fmtNumber(clean.length) + '자입니다.',
            {
              position: endLoc.position, line: endLoc.line, column: endLoc.column,
              hint: '패딩을 빼거나(옵션 끔) 빠진 글자가 없는지 확인하세요.'
            })
        };
      }
      if (dataLen % 4 === 1) {
        return {
          ok: false,
          error: makeError('INVALID_LENGTH', 'Base64 길이 오류 — ' + endLoc.line + '번째 줄 ' + endLoc.column + '번째 칸',
            '패딩을 뺀 길이가 ' + fmtNumber(dataLen) + '자(4로 나눈 나머지 1)입니다 — Base64 문자열은 이 길이가 될 수 없습니다. 1~2글자가 빠졌는지 확인하세요.',
            {
              position: endLoc.position, line: endLoc.line, column: endLoc.column,
              hint: '원본 문자열을 처음부터 끝까지 다시 복사해 보세요.'
            })
        };
      }
    }

    if (dataLen === 0) {
      return {
        ok: false,
        error: makeError('INVALID_LENGTH', 'Base64 길이 오류',
          '패딩(=)만 있고 데이터가 없습니다. 디코딩할 Base64 문자열을 확인해 주세요.',
          { position: 1, line: 1, column: 1 })
      };
    }

    var warnings = [];
    if (!urlSafe && padCount === 0 && dataLen % 4 !== 0) {
      warnings.push({
        code: 'MISSING_PADDING',
        message: '패딩(=)이 없습니다. 길이 ' + fmtNumber(dataLen) + '자(4로 나눈 나머지 ' + (dataLen % 4) +
          ')를 패딩 없는 Base64로 해석했습니다.'
      });
    }

    var outLen = Math.floor(dataLen * 3 / 4);
    var bytes = new Uint8Array(outLen);
    var val = 0;
    var bits = 0;
    var oi = 0;
    for (var m = 0; m < dataLen; m++) {
      var c = clean[m].ch.charCodeAt(0);
      var v = c < 128 ? table[c] : -1;
      val = (val << 6) | v;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        bytes[oi++] = (val >> bits) & 0xFF;
      }
    }
    /* 오류 위치 안내용: 각 결과 바이트가 나온 4글자 묶음의 시작 위치 */
    var origins = new Int32Array(outLen);
    for (var bi = 0; bi < outLen; bi++) {
      var ci = Math.floor(bi / 3) * 4;
      if (ci >= dataLen) ci = dataLen - 1;
      origins[bi] = clean[ci].idx;
    }
    return { ok: true, bytes: bytes, origins: origins, warnings: warnings, alphabet: alphabet };
  }

  /* ── URL 퍼센트 인코딩 ──────────────────────────────────────────── */

  function percentEncode(text, variant, plusSpace) {
    var keep = variant === 'uri' ? URI_KEEP : (variant === 'form' ? FORM_KEEP : COMPONENT_KEEP);
    var out = '';
    var i = 0;
    while (i < text.length) {
      var ch = text.charAt(i);
      if (keep.test(ch)) {
        out += ch;
        i++;
        continue;
      }
      if (variant === 'form' && ch === ' ' && plusSpace) {
        out += '+';
        i++;
        continue;
      }
      var cp = text.codePointAt(i);
      var piece = String.fromCodePoint(cp);
      var b = utf8Encode(piece);
      for (var k = 0; k < b.length; k++) out += '%' + hexByte(b[k]);
      i += piece.length;
    }
    return out;
  }

  function findPercentSequences(text) {
    var out = [];
    var re = /%[0-9A-Fa-f]{2}/g;
    var m;
    while ((m = re.exec(text)) !== null) out.push({ index: m.index, seq: m[0] });
    return out;
  }

  function findDoubleEncoded(text) {
    var out = [];
    var re = /%25[0-9A-Fa-f]{2}/g;
    var m;
    while ((m = re.exec(text)) !== null) out.push({ index: m.index, seq: m[0] });
    return out;
  }

  /* ── 결과 객체 ─────────────────────────────────────────────────── */

  function makeResult(mode, direction, input, output, inputBytes, outputBytes, preview, warnings, extra) {
    var ratio = null;
    if (inputBytes > 0) ratio = ((outputBytes - inputBytes) / inputBytes) * 100;
    var r = {
      ok: true,
      mode: mode,
      direction: direction,
      input: input,
      output: output,
      inputChars: input.length,
      outputChars: output.length,
      inputBytes: inputBytes,
      outputBytes: outputBytes,
      ratioPercent: ratio,
      hexPreview: preview,
      warnings: warnings || []
    };
    if (extra) {
      for (var k in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, k)) r[k] = extra[k];
      }
    }
    return r;
  }

  function decodeBytesToText(bytes, origins, input, inputBytes, warnings) {
    var preview = hexPreviewOf(bytes);
    var v = validateUtf8(bytes);
    var originIndex = origins && origins.length ? origins[Math.min(v.offset || 0, origins.length - 1)] : -1;
    var loc = originIndex >= 0 ? locate(input, originIndex) : null;
    if (!v.ok) {
      var extra = {
        byteOffset: v.offset,
        byteHex: hexByte(v.byte),
        hint: '인코딩 문법은 맞지만 풀어낸 바이트가 올바른 UTF-8이 아닙니다. EUC-KR 같은 다른 인코딩이나 이진 데이터일 수 있으니, 아래 헥사 미리보기로 바이트 값을 확인해 보세요.'
      };
      if (loc) {
        extra.position = loc.position;
        extra.line = loc.line;
        extra.column = loc.column;
      }
      var title = 'UTF-8 해석 오류' + (loc ? ' — ' + loc.line + '번째 줄 ' + loc.column + '번째 칸' : '');
      return {
        ok: false,
        error: makeError('INVALID_UTF8', title, utf8FailureMessage(v, 'UTF-8 해석 오류 —'), extra),
        hexPreview: preview,
        inputBytes: inputBytes,
        warnings: warnings || []
      };
    }
    var output;
    try {
      output = utf8DecodeFatal(bytes);
    } catch (e) {
      return {
        ok: false,
        error: makeError('INVALID_UTF8', 'UTF-8 해석 오류', '디코딩한 바이트를 UTF-8 텍스트로 바꾸지 못했습니다.', {
          byteOffset: v.offset || 0,
          hint: '헥사 미리보기로 바이트 값을 확인해 보세요.'
        }),
        hexPreview: preview,
        inputBytes: inputBytes,
        warnings: warnings || []
      };
    }
    return { ok: true, output: output, hexPreview: preview };
  }

  /* ── Base64 인코딩/디코딩 ───────────────────────────────────────── */

  function runBase64Encode(input, opts, urlSafe) {
    var bytes = utf8Encode(input);
    var warnings = [];
    var lone = findLoneSurrogate(input);
    if (lone >= 0) {
      var ll = locate(input, lone);
      warnings.push({
        code: 'LONE_SURROGATE',
        message: '짝 없는 서로게이트 문자가 ' + ll.line + '번째 줄 ' + ll.column +
          '번째 칸에 있어 UTF-8 규칙에 따라 U+FFFD(EF BF BD)로 대체해 인코딩했습니다.'
      });
    }
    var padding = urlSafe ? !!opts.urlPadding : opts.padding !== false;
    var out = bytesToBase64(bytes, { urlSafe: urlSafe, padding: padding });
    var wrapped = false;
    if (!urlSafe && opts.wrap76) {
      out = wrap76(out);
      wrapped = true;
    }
    return makeResult(
      urlSafe ? 'base64url' : 'base64', 'encode', input, out,
      bytes.length, utf8ByteLength(out), hexPreviewOf(bytes), warnings,
      { padding: padding, wrap76: wrapped, previewKind: 'input-utf8' }
    );
  }

  function runBase64Decode(input, opts, urlSafe) {
    var inputBytes = utf8ByteLength(input);
    var dec = base64ToBytes(input, { urlSafe: urlSafe, ignoreWhitespace: opts.ignoreWhitespace !== false });
    if (!dec.ok) {
      return { ok: false, error: dec.error, hexPreview: null, inputBytes: inputBytes, warnings: [] };
    }
    var textRes = decodeBytesToText(dec.bytes, dec.origins, input, inputBytes, dec.warnings);
    if (!textRes.ok) return textRes;
    return makeResult(
      urlSafe ? 'base64url' : 'base64', 'decode', input, textRes.output,
      inputBytes, dec.bytes.length, textRes.hexPreview, dec.warnings,
      { previewKind: 'decoded-bytes' }
    );
  }

  /* ── URL 인코딩/디코딩 ──────────────────────────────────────────── */

  function runUrlEncode(input, opts) {
    var variant = opts.urlVariant;
    var plusSpace = opts.plusSpace !== false;
    var lone = findLoneSurrogate(input);
    if (lone >= 0) {
      var ll = locate(input, lone);
      return {
        ok: false,
        error: makeError('INVALID_SURROGATE', '짝 없는 서로게이트 문자 — ' + ll.line + '번째 줄 ' + ll.column + '번째 칸',
          '짝 없는 서로게이트 문자가 ' + ll.line + '번째 줄 ' + ll.column + '번째 칸(전체 ' +
          fmtNumber(ll.position) + '번째)에 있어 UTF-8로 바꿀 수 없습니다.',
          {
            position: ll.position, line: ll.line, column: ll.column, charCode: input.charCodeAt(lone),
            hint: '복사·붙여넣기가 깨진 글자입니다. 원문에서 그 글자를 지우거나 다시 입력해 주세요.'
          }),
        hexPreview: null,
        inputBytes: utf8ByteLength(input),
        warnings: []
      };
    }
    var out = percentEncode(input, variant, plusSpace);
    var bytes = utf8Encode(input);
    var warnings = [];
    var seqs = findPercentSequences(input);
    if (seqs.length) {
      warnings.push({
        code: 'ALREADY_ENCODED_INPUT',
        count: seqs.length,
        firstIndex: seqs[0].index,
        message: '입력에 이미 URL 인코딩된 %XX 시퀀스가 ' + seqs.length + '개 있습니다 (' + seqs[0].seq +
          ' 등). 그대로 인코딩하면 %가 %25로 바뀌어 이중 인코딩(%25XX)이 됩니다. 정말 한 번 더 인코딩하려는 것이 맞는지 확인하세요.'
      });
    }
    return makeResult(
      'url', 'encode', input, out, bytes.length, utf8ByteLength(out),
      hexPreviewOf(bytes), warnings,
      { urlVariant: variant, plusSpace: plusSpace, previewKind: 'input-utf8' }
    );
  }

  function runUrlDecode(input, opts) {
    var variant = opts.urlVariant;
    var plusSpace = opts.plusSpace !== false;
    var inputBytes = utf8ByteLength(input);
    var lone = findLoneSurrogate(input);
    if (lone >= 0) {
      var l0 = locate(input, lone);
      return {
        ok: false,
        error: makeError('INVALID_SURROGATE', '짝 없는 서로게이트 문자 — ' + l0.line + '번째 줄 ' + l0.column + '번째 칸',
          '짝 없는 서로게이트 문자가 ' + l0.line + '번째 줄 ' + l0.column + '번째 칸(전체 ' +
          fmtNumber(l0.position) + '번째)에 있습니다.',
          { position: l0.position, line: l0.line, column: l0.column, charCode: input.charCodeAt(lone) }),
        hexPreview: null, inputBytes: inputBytes, warnings: []
      };
    }

    var bytes = [];
    var origins = [];
    var i = 0;
    while (i < input.length) {
      var ch = input.charAt(i);
      if (ch === '%') {
        if (i + 2 >= input.length) {
          var le = locate(input, i);
          return {
            ok: false,
            error: makeError('INVALID_PERCENT', '잘못된 % 인코딩 — ' + le.line + '번째 줄 ' + le.column + '번째 칸',
              '문자열이 % 뒤에서 끝났습니다. % 뒤에는 16진수 2자리(예: %20)가 와야 합니다.',
              {
                position: le.position, line: le.line, column: le.column, char: '%',
                hint: '% 기호 자체를 보내려면 %25로 써야 합니다.'
              }),
            hexPreview: null, inputBytes: inputBytes, warnings: []
          };
        }
        var h1 = input.charAt(i + 1);
        var h2 = input.charAt(i + 2);
        if (!isHexChar(h1) || !isHexChar(h2)) {
          var lp = locate(input, i);
          var got = '%' + (isHexChar(h1) ? h1 + h2 : h1);
          return {
            ok: false,
            error: makeError('INVALID_PERCENT', '잘못된 % 인코딩 — ' + lp.line + '번째 줄 ' + lp.column + '번째 칸',
              '% 뒤에 16진수 2자리가 와야 하는데 ' + describeChar(got) + '가 있습니다.' +
              (isHexChar(h1) ? ' 두 번째 자리 ' + describeChar(h2) + '가 16진수(0–9, A–F)가 아닙니다.' : ''),
              {
                position: lp.position, line: lp.line, column: lp.column, char: '%',
                hint: '16진수 자리에는 0–9, A–F만 올 수 있습니다(대소문자 무관). % 기호 자체는 %25로 씁니다.'
              }),
            hexPreview: null, inputBytes: inputBytes, warnings: []
          };
        }
        var byte = parseInt(h1 + h2, 16);
        if (variant === 'uri' && byte < 0x80 && URI_RESERVED.indexOf(String.fromCharCode(byte)) !== -1) {
          /* decodeURI 와 같이 예약 문자(%2F, %23 등)는 그대로 둔다 */
          bytes.push(0x25, h1.charCodeAt(0), h2.charCodeAt(0));
          origins.push(i, i, i);
        } else {
          bytes.push(byte);
          origins.push(i);
        }
        i += 3;
        continue;
      }
      if (variant === 'form' && ch === '+' && plusSpace) {
        bytes.push(0x20);
        origins.push(i);
        i++;
        continue;
      }
      var cp = input.codePointAt(i);
      var piece = String.fromCodePoint(cp);
      var b = utf8Encode(piece);
      for (var k = 0; k < b.length; k++) {
        bytes.push(b[k]);
        origins.push(i);
      }
      i += piece.length;
    }

    var u8 = new Uint8Array(bytes);
    var textRes = decodeBytesToText(u8, origins, input, inputBytes, []);
    if (!textRes.ok) return textRes;

    var warnings = [];
    var dblIn = findDoubleEncoded(input);
    if (dblIn.length) {
      warnings.push({
        code: 'DOUBLE_ENCODED_INPUT',
        count: dblIn.length,
        firstIndex: dblIn[0].index,
        message: '입력에서 이중 인코딩(%25XX) 패턴이 ' + dblIn.length + '개 감지되었습니다 (' + dblIn[0].seq +
          ' 등). 한 번 디코딩한 결과에 %XX가 남아 있을 수 있으니, 원래 값을 얻으려면 한 번 더 디코딩해야 할 수 있습니다.'
      });
    }
    if (variant !== 'uri') {
      var outSeq = findPercentSequences(textRes.output);
      if (outSeq.length) {
        warnings.push({
          code: 'DOUBLE_ENCODED_OUTPUT',
          count: outSeq.length,
          firstIndex: outSeq[0].index,
          message: '디코딩 결과에 %XX 시퀀스가 ' + outSeq.length + '개 남아 있습니다 (' + outSeq[0].seq +
          ' 등). 이중 인코딩된 값이라면 디코딩을 한 번 더 해야 합니다.'
        });
      }
    }

    return makeResult(
      'url', 'decode', input, textRes.output, inputBytes, u8.length,
      textRes.hexPreview, warnings,
      { urlVariant: variant, plusSpace: plusSpace, previewKind: 'decoded-bytes' }
    );
  }

  /* ── 통합 변환 ─────────────────────────────────────────────────── */

  function transform(mode, direction, input, options) {
    var text = input == null ? '' : String(input);
    var opts = normalizeOptions(options);
    if (text.length > MAX_CHARS) {
      return {
        ok: false,
        error: makeError('TOO_LARGE', '입력 상한 초과 — 변환을 중단했습니다',
          '입력이 너무 큽니다. 최대 ' + fmtNumber(MAX_CHARS) + '자까지 변환할 수 있습니다 (현재 ' +
          fmtNumber(text.length) + '자). 나눠서 변환해 주세요.',
          { hint: '긴 문자열은 필요한 부분만 잘라서 변환해 보세요.' }),
        hexPreview: null,
        inputBytes: utf8ByteLength(text),
        warnings: []
      };
    }
    if (mode === 'base64') {
      return direction === 'encode' ? runBase64Encode(text, opts, false) : runBase64Decode(text, opts, false);
    }
    if (mode === 'base64url') {
      return direction === 'encode' ? runBase64Encode(text, opts, true) : runBase64Decode(text, opts, true);
    }
    if (mode === 'url') {
      return direction === 'encode' ? runUrlEncode(text, opts) : runUrlDecode(text, opts);
    }
    return {
      ok: false,
      error: makeError('INVALID_MODE', '알 수 없는 변환 방식', '지원하지 않는 변환 방식입니다.'),
      hexPreview: null, inputBytes: 0, warnings: []
    };
  }

  /* ── 표시용 이름·요약 ───────────────────────────────────────────── */

  function modeName(mode) {
    if (mode === 'base64') return 'Base64';
    if (mode === 'base64url') return 'Base64URL';
    if (mode === 'url') return 'URL';
    return String(mode);
  }

  function variantName(variant) {
    if (variant === 'uri') return 'encodeURI (전체 URL)';
    if (variant === 'form') return '폼 방식 (x-www-form-urlencoded)';
    return 'encodeURIComponent (값 하나)';
  }

  function describeTransform(mode, direction, options) {
    var opts = normalizeOptions(options);
    var dir = direction === 'decode' ? '디코딩' : '인코딩';
    if (mode === 'url') {
      var extra = opts.urlVariant === 'form' ? ' · 공백 ' + (opts.plusSpace ? '+ ↔ %20' : '%20') : '';
      return 'URL ' + dir + ' (' + variantName(opts.urlVariant) + extra + ')';
    }
    return modeName(mode) + ' ' + dir;
  }

  function optionSummary(mode, direction, options) {
    var opts = normalizeOptions(options);
    var parts = [];
    if (mode === 'base64') {
      if (direction === 'encode') {
        parts.push('패딩(=) ' + (opts.padding ? '포함' : '생략'));
        parts.push('76자 줄바꿈 ' + (opts.wrap76 ? '켬' : '끔'));
      } else {
        parts.push('공백·개행 ' + (opts.ignoreWhitespace ? '무시' : '오류로 처리'));
      }
    } else if (mode === 'base64url') {
      if (direction === 'encode') parts.push('패딩(=) ' + (opts.urlPadding ? '포함' : '생략'));
      else parts.push('공백·개행 ' + (opts.ignoreWhitespace ? '무시' : '오류로 처리'));
    } else if (mode === 'url') {
      parts.push(variantName(opts.urlVariant));
      if (opts.urlVariant === 'form') parts.push('공백 ' + (opts.plusSpace ? '+' : '%20'));
    }
    return parts.join(' · ');
  }

  function formatRatio(percent) {
    if (percent == null || !isFinite(percent)) return '—';
    var v = Math.round(percent * 10) / 10;
    var sign = v > 0 ? '+' : '';
    return sign + v.toFixed(1) + '%';
  }

  /* ── TXT 리포트 ────────────────────────────────────────────────── */

  function buildTextReport(res, meta) {
    meta = meta || {};
    var lines = [];
    lines.push('Base64 · URL 코덱 변환 결과');
    if (meta.date) lines.push('생성: ' + meta.date);
    lines.push('방식: ' + (meta.label || modeName(res.mode) + ' ' + (res.direction === 'decode' ? '디코딩' : '인코딩')));
    if (meta.options) lines.push('옵션: ' + meta.options);
    lines.push('입력: ' + fmtNumber(res.inputChars) + '자 · ' + fmtNumber(res.inputBytes) + '바이트(UTF-8)');
    lines.push('결과: ' + fmtNumber(res.outputChars) + '자 · ' + fmtNumber(res.outputBytes) + '바이트(UTF-8)');
    lines.push('크기 변화: ' + formatRatio(res.ratioPercent));
    lines.push('');
    if (res.ok) {
      lines.push('[입력]');
      lines.push(res.input);
      lines.push('');
      lines.push('[결과]');
      lines.push(res.output);
      lines.push('');
      if (res.hexPreview) {
        lines.push('[바이트 미리보기' + (res.hexPreview.truncated ? ' — 앞 ' + res.hexPreview.shownBytes + '바이트' : '') + ']');
        lines.push(res.hexPreview.hex || '(없음)');
        lines.push('');
      }
      if (res.warnings && res.warnings.length) {
        lines.push('[주의]');
        for (var i = 0; i < res.warnings.length; i++) lines.push('- ' + res.warnings[i].message);
        lines.push('');
      }
    } else {
      lines.push('[오류]');
      lines.push(res.error.title);
      lines.push(res.error.message);
      if (res.error.hint) lines.push('해결 힌트: ' + res.error.hint);
    }
    lines.push('※ 모든 처리는 브라우저 안에서만 이루어졌으며 서버로 전송되지 않았습니다.');
    return lines.join('\n');
  }

  /* ── 예시 프리셋 4종 ───────────────────────────────────────────── */

  var PRESETS = {
    korean: {
      label: '한글+이모지',
      mode: 'base64',
      direction: 'encode',
      input: '안녕하세요 😀'
    },
    url: {
      label: 'URL 쿼리',
      mode: 'url',
      direction: 'encode',
      variant: 'uri',
      input: 'https://example.com/search?q=한글 테스트&page=2#결과'
    },
    jwt: {
      label: 'JWT 페이로드',
      mode: 'base64url',
      direction: 'decode',
      input: 'eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6Iu2Zjeq4uOuPmSIsImlhdCI6MTUxNjIzOTAyMn0'
    },
    double: {
      label: '이중 인코딩',
      mode: 'url',
      direction: 'decode',
      variant: 'component',
      input: '%ED%95%9C%EA%B8%80%2520%ED%85%8C%EC%8A%A4%ED%8A%B8'
    }
  };

  function getPreset(name) {
    var p = PRESETS[name] || PRESETS.korean;
    return {
      label: p.label, mode: p.mode, direction: p.direction,
      variant: p.variant || 'component', input: p.input
    };
  }

  return {
    LIMITS: { maxChars: MAX_CHARS, hexPreviewMax: HEX_PREVIEW_MAX },
    MAX_CHARS: MAX_CHARS,
    HEX_PREVIEW_MAX: HEX_PREVIEW_MAX,
    PRESETS: PRESETS,
    getPreset: getPreset,
    fmtNumber: fmtNumber,
    utf8ByteLength: utf8ByteLength,
    locate: locate,
    validateUtf8: validateUtf8,
    bytesToBase64: bytesToBase64,
    base64ToBytes: base64ToBytes,
    wrap76: wrap76,
    normalizeOptions: normalizeOptions,
    transform: transform,
    encodeBase64: function (text, options) { return transform('base64', 'encode', text, options); },
    decodeBase64: function (text, options) { return transform('base64', 'decode', text, options); },
    encodeBase64Url: function (text, options) { return transform('base64url', 'encode', text, options); },
    decodeBase64Url: function (text, options) { return transform('base64url', 'decode', text, options); },
    encodeUrl: function (text, options) { return transform('url', 'encode', text, options); },
    decodeUrl: function (text, options) { return transform('url', 'decode', text, options); },
    modeName: modeName,
    variantName: variantName,
    describeTransform: describeTransform,
    optionSummary: optionSummary,
    formatRatio: formatRatio,
    buildTextReport: buildTextReport
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Base64UrlCore;
