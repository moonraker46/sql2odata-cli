// sql2odata — SQL to OData v4 Translator Engine
// Ported from the VS Code extension (v0.0.3) as standalone ESM module

function tokenize(sql) {
  const tokens = [];
  let i = 0;
  while (i < sql.length) {
    if (/\s/.test(sql[i])) { i++; continue; }
    // String literal (handles escaped quotes like 'O''Brien')
    if (sql[i] === "'") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'" && j + 1 < sql.length && sql[j + 1] === "'") { j += 2; }
        else if (sql[j] === "'") { break; }
        else { j++; }
      }
      tokens.push(sql.substring(i, j + 1));
      i = j + 1;
      continue;
    }
    if (sql[i] === '(' || sql[i] === ')' || sql[i] === ',') { tokens.push(sql[i]); i++; continue; }
    if (['<', '>', '!', '='].includes(sql[i])) {
      let op = sql[i];
      if (i + 1 < sql.length && sql[i + 1] === '=') { op += '='; i++; }
      else if (sql[i] === '<' && i + 1 < sql.length && sql[i + 1] === '>') { op = '<>'; i++; }
      tokens.push(op); i++; continue;
    }
    let j = i;
    while (j < sql.length && !/[\s(),<>=!']/.test(sql[j])) j++;
    if (j > i) { tokens.push(sql.substring(i, j)); i = j; } else { i++; }
  }
  return tokens;
}

function findKeyword(tokens, keyword, start = 0) {
  let depth = 0;
  const parts = keyword.split(' ');
  for (let i = start; i < tokens.length; i++) {
    if (tokens[i] === '(') depth++;
    if (tokens[i] === ')') depth--;
    if (depth === 0 && tokens[i].toUpperCase() === parts[0]) {
      if (parts.length === 1) return i;
      if (parts.length === 2 && i + 1 < tokens.length && tokens[i + 1].toUpperCase() === parts[1]) return i;
      if (parts.length === 3 && i + 2 < tokens.length && tokens[i + 1].toUpperCase() === parts[1] && tokens[i + 2].toUpperCase() === parts[2]) return i;
    }
  }
  return -1;
}

function extractBetween(tokens, start, end) {
  return tokens.slice(start, end);
}

function parseSelect(sql) {
  const tokens = tokenize(sql);
  const result = {
    columns: [], table: '', where: '', orderBy: '', top: '', skip: '',
    groupBy: '', having: '', distinct: false, count: false, joins: [],
  };

  const selectIdx = findKeyword(tokens, 'SELECT');
  if (selectIdx === -1) throw new Error('SELECT keyword not found');
  let colStart = selectIdx + 1;

  if (colStart < tokens.length && tokens[colStart].toUpperCase() === 'DISTINCT') { result.distinct = true; colStart++; }
  if (colStart < tokens.length && tokens[colStart].toUpperCase() === 'TOP') { result.top = tokens[colStart + 1]; colStart += 2; }
  if (colStart < tokens.length && tokens[colStart].toUpperCase() === 'COUNT' && tokens[colStart + 1] === '(') { result.count = true; }

  const fromIdx = findKeyword(tokens, 'FROM');
  if (fromIdx === -1) throw new Error('FROM keyword not found');

  const colTokens = extractBetween(tokens, colStart, fromIdx);
  result.columns = colTokens.join(' ').split(',').map(c => c.trim()).filter(Boolean);

  let tableEndIdx = tokens.length;
  const clauseKeywords = ['WHERE', 'ORDER', 'GROUP', 'HAVING', 'LIMIT', 'OFFSET', 'INNER', 'LEFT', 'RIGHT', 'OUTER', 'JOIN', 'CROSS'];
  for (let i = fromIdx + 1; i < tokens.length; i++) {
    if (clauseKeywords.includes(tokens[i].toUpperCase())) { tableEndIdx = i; break; }
  }
  result.table = extractBetween(tokens, fromIdx + 1, tableEndIdx)[0] || '';

  // Parse JOINs
  let pos = tableEndIdx;
  while (pos < tokens.length) {
    const upper = tokens[pos].toUpperCase();
    if (['INNER', 'LEFT', 'RIGHT', 'OUTER', 'CROSS', 'JOIN'].includes(upper)) {
      let joinType = '';
      while (pos < tokens.length && tokens[pos].toUpperCase() !== 'JOIN') { joinType += tokens[pos].toUpperCase() + ' '; pos++; }
      joinType += 'JOIN'; pos++;
      const joinTable = tokens[pos] || ''; pos++;
      let alias = joinTable;
      if (pos < tokens.length && tokens[pos].toUpperCase() === 'AS') { pos++; alias = tokens[pos] || joinTable; pos++; }
      else if (pos < tokens.length && tokens[pos].toUpperCase() === 'ON') { /* no alias */ }
      else if (pos < tokens.length && !['ON', 'WHERE', 'ORDER', 'GROUP', 'HAVING'].includes(tokens[pos].toUpperCase())) { alias = tokens[pos]; pos++; }
      let onClause = '';
      if (pos < tokens.length && tokens[pos].toUpperCase() === 'ON') {
        pos++;
        const onStart = pos;
        while (pos < tokens.length && !['WHERE', 'ORDER', 'GROUP', 'HAVING', 'INNER', 'LEFT', 'RIGHT', 'OUTER', 'CROSS', 'JOIN', 'LIMIT', 'OFFSET'].includes(tokens[pos].toUpperCase())) { pos++; }
        onClause = extractBetween(tokens, onStart, pos).join(' ');
      }
      result.joins.push({ type: joinType, table: joinTable, alias, on: onClause });
    } else { break; }
  }

  // WHERE
  const whereIdx = findKeyword(tokens, 'WHERE');
  if (whereIdx !== -1) {
    let endIdx = tokens.length;
    for (const kw of ['ORDER', 'GROUP', 'HAVING', 'LIMIT', 'OFFSET']) {
      const kwIdx = findKeyword(tokens, kw, whereIdx + 1);
      if (kwIdx !== -1 && kwIdx < endIdx) endIdx = kwIdx;
    }
    result.where = extractBetween(tokens, whereIdx + 1, endIdx).join(' ');
  }

  // ORDER BY
  const orderIdx = findKeyword(tokens, 'ORDER BY');
  if (orderIdx !== -1) {
    let endIdx = tokens.length;
    for (const kw of ['LIMIT', 'OFFSET']) {
      const kwIdx = findKeyword(tokens, kw, orderIdx + 2);
      if (kwIdx !== -1 && kwIdx < endIdx) endIdx = kwIdx;
    }
    result.orderBy = extractBetween(tokens, orderIdx + 2, endIdx).join(' ');
  }

  // GROUP BY
  const groupIdx = findKeyword(tokens, 'GROUP BY');
  if (groupIdx !== -1) {
    let endIdx = tokens.length;
    for (const kw of ['HAVING', 'ORDER', 'LIMIT', 'OFFSET']) {
      const kwIdx = findKeyword(tokens, kw, groupIdx + 2);
      if (kwIdx !== -1 && kwIdx < endIdx) endIdx = kwIdx;
    }
    result.groupBy = extractBetween(tokens, groupIdx + 2, endIdx).join(' ');
  }

  // HAVING
  const havingIdx = findKeyword(tokens, 'HAVING');
  if (havingIdx !== -1) {
    let endIdx = tokens.length;
    for (const kw of ['ORDER', 'LIMIT', 'OFFSET']) {
      const kwIdx = findKeyword(tokens, kw, havingIdx + 1);
      if (kwIdx !== -1 && kwIdx < endIdx) endIdx = kwIdx;
    }
    result.having = extractBetween(tokens, havingIdx + 1, endIdx).join(' ');
  }

  // LIMIT
  const limitIdx = findKeyword(tokens, 'LIMIT');
  if (limitIdx !== -1 && !result.top) { result.top = tokens[limitIdx + 1] || ''; }

  // OFFSET
  const offsetIdx = findKeyword(tokens, 'OFFSET');
  if (offsetIdx !== -1) { result.skip = tokens[offsetIdx + 1] || ''; }

  return result;
}

function translateCondition(condition) {
  if (!condition.trim()) return '';
  let r = condition;

  // NOT LIKE before LIKE to avoid partial matches
  r = r.replace(/(\w+(?:\.\w+)?)\s+NOT\s+LIKE\s+'%([^']+)%'/gi, "not contains($1,'$2')");
  r = r.replace(/(\w+(?:\.\w+)?)\s+NOT\s+LIKE\s+'([^']+)%'/gi, "not startswith($1,'$2')");
  r = r.replace(/(\w+(?:\.\w+)?)\s+NOT\s+LIKE\s+'%([^']+)'/gi, "not endswith($1,'$2')");
  r = r.replace(/(\w+(?:\.\w+)?)\s+NOT\s+LIKE\s+%([^%\s]+)%/gi, "not contains($1,'$2')");
  r = r.replace(/(\w+(?:\.\w+)?)\s+NOT\s+LIKE\s+([^%\s']+)%/gi, "not startswith($1,'$2')");
  r = r.replace(/(\w+(?:\.\w+)?)\s+NOT\s+LIKE\s+%([^%\s']+)/gi, "not endswith($1,'$2')");

  r = r.replace(/(\w+(?:\.\w+)?)\s+LIKE\s+'%([^']+)%'/gi, "contains($1,'$2')");
  r = r.replace(/(\w+(?:\.\w+)?)\s+LIKE\s+'([^']+)%'/gi, "startswith($1,'$2')");
  r = r.replace(/(\w+(?:\.\w+)?)\s+LIKE\s+'%([^']+)'/gi, "endswith($1,'$2')");
  r = r.replace(/(\w+(?:\.\w+)?)\s+LIKE\s+%([^%\s]+)%/gi, "contains($1,'$2')");
  r = r.replace(/(\w+(?:\.\w+)?)\s+LIKE\s+([^%\s']+)%/gi, "startswith($1,'$2')");
  r = r.replace(/(\w+(?:\.\w+)?)\s+LIKE\s+%([^%\s']+)/gi, "endswith($1,'$2')");

  // NOT IN before IN
  r = r.replace(/(\w+(?:\.\w+)?)\s+NOT\s+IN\s*\(([^)]+)\)/gi, (_, f, v) =>
    'not(' + v.split(',').map(x => `${f} eq ${x.trim()}`).join(' or ') + ')');
  r = r.replace(/(\w+(?:\.\w+)?)\s+IN\s*\(([^)]+)\)/gi, (_, f, v) =>
    '(' + v.split(',').map(x => `${f} eq ${x.trim()}`).join(' or ') + ')');

  r = r.replace(/(\w+(?:\.\w+)?)\s+BETWEEN\s+(\S+)\s+AND\s+(\S+)/gi, '$1 ge $2 and $1 le $3');
  r = r.replace(/(\w+(?:\.\w+)?)\s+IS\s+NOT\s+NULL/gi, '$1 ne null');
  r = r.replace(/(\w+(?:\.\w+)?)\s+IS\s+NULL/gi, '$1 eq null');

  r = r.replace(/\s*<>\s*/g, ' ne ');
  r = r.replace(/\s*!=\s*/g, ' ne ');
  r = r.replace(/\s*>=\s*/g, ' ge ');
  r = r.replace(/\s*<=\s*/g, ' le ');
  r = r.replace(/\s*>\s*/g, ' gt ');
  r = r.replace(/\s*<\s*/g, ' lt ');
  r = r.replace(/(?<![a-zA-Z])=(?!=)/g, ' eq ');

  r = r.replace(/\bAND\b/gi, 'and');
  r = r.replace(/\bOR\b/gi, 'or');
  r = r.replace(/\bNOT\b/gi, 'not');

  return r.replace(/\s+/g, ' ').trim();
}

function buildODataUrl(parsed) {
  const params = [];
  const entitySet = parsed.table;

  // $select (skip when GROUP BY is active)
  if (parsed.columns.length > 0 && !parsed.groupBy) {
    const isStarOnly = parsed.columns.length === 1 && parsed.columns[0] === '*';
    const isCountOnly = parsed.columns.length === 1 && /^COUNT\s*\(\s*\*?\s*\)$/i.test(parsed.columns[0]);
    if (isCountOnly || parsed.count) {
      params.push('$count=true');
    } else if (!isStarOnly) {
      const selectCols = parsed.columns
        .filter(c => !/^(COUNT|SUM|AVG|MIN|MAX)\s*\(/i.test(c))
        .map(c => c.replace(/^\w+\./, ''));
      if (selectCols.length > 0) params.push('$select=' + selectCols.join(','));
    }
  }

  if (parsed.joins.length > 0) params.push('$expand=' + parsed.joins.map(j => j.table).join(','));
  if (parsed.where) params.push('$filter=' + translateCondition(parsed.where));

  if (parsed.orderBy) {
    let orderBy = parsed.orderBy;
    orderBy = orderBy.replace(/\bASC\b/gi, 'asc');
    orderBy = orderBy.replace(/\bDESC\b/gi, 'desc');
    orderBy = orderBy.replace(/\b\w+\./g, '');
    params.push('$orderby=' + orderBy);
  }

  if (parsed.top) params.push('$top=' + parsed.top);
  if (parsed.skip) params.push('$skip=' + parsed.skip);

  if (parsed.groupBy) {
    const groupCols = parsed.groupBy.split(',').map(c => c.trim().replace(/^\w+\./, ''));
    const aggregations = [];
    for (const col of parsed.columns) {
      const m = col.match(/^(COUNT|SUM|AVG|MIN|MAX)\s*\(\s*(\*|\w+(?:\.\w+)?)\s*\)(?:\s+(?:AS\s+)?(\w+))?/i);
      if (m) {
        const func = m[1].toLowerCase();
        const field = m[2] === '*' ? '$count' : m[2].replace(/^\w+\./, '');
        const alias = m[3] || `${func}_${field}`;
        if (field === '$count') { aggregations.push(`$count as ${alias}`); }
        else { aggregations.push(`${field} with ${func} as ${alias}`); }
      }
    }
    let apply = `groupby((${groupCols.join(',')})`;
    if (aggregations.length > 0) apply += `,aggregate(${aggregations.join(',')})`;
    apply += ')';
    if (parsed.having) apply += `/filter(${translateCondition(parsed.having)})`;
    params.push('$apply=' + apply);
  }

  return { url: `/${entitySet}` + (params.length > 0 ? '?' + params.join('&') : ''), method: 'GET' };
}

function translateInsert(sql) {
  const match = sql.match(/INSERT\s+INTO\s+(\w+)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/i);
  if (!match) throw new Error('Invalid INSERT syntax');
  const table = match[1];
  const columns = match[2].split(',').map(c => c.trim());
  const values = match[3].split(',').map(v => v.trim());
  const body = {};
  columns.forEach((col, i) => {
    let val = values[i];
    if (typeof val === 'string' && val.startsWith("'") && val.endsWith("'")) val = val.slice(1, -1);
    else if (!isNaN(Number(val))) val = Number(val);
    else if (val === 'true' || val === 'false') val = val === 'true';
    else if (val === 'null' || val === 'NULL') val = null;
    body[col] = val;
  });
  return { url: `/${table}`, method: 'POST', body: JSON.stringify(body, null, 2) };
}

function translateUpdate(sql) {
  const tokens = tokenize(sql);
  const setIdx = findKeyword(tokens, 'SET');
  const whereIdx = findKeyword(tokens, 'WHERE');
  if (setIdx === -1) throw new Error('SET keyword not found');
  const table = tokens[1];
  const setEnd = whereIdx !== -1 ? whereIdx : tokens.length;
  const assignments = extractBetween(tokens, setIdx + 1, setEnd).join(' ').split(',').map(a => a.trim());
  const body = {};
  for (const assign of assignments) {
    const eqIdx = assign.indexOf('=');
    if (eqIdx === -1) continue;
    const col = assign.substring(0, eqIdx).trim();
    let val = assign.substring(eqIdx + 1).trim();
    if (typeof val === 'string' && val.startsWith("'") && val.endsWith("'")) val = val.slice(1, -1);
    else if (!isNaN(Number(val))) val = Number(val);
    else if (val === 'true' || val === 'false') val = val === 'true';
    else if (val === 'null' || val === 'NULL') val = null;
    body[col] = val;
  }
  let keyFilter = '';
  if (whereIdx !== -1) {
    keyFilter = '(' + extractBetween(tokens, whereIdx + 1, tokens.length).join(' ').replace(/\s*=\s*/g, '=') + ')';
  }
  return { url: `/${table}${keyFilter}`, method: 'PATCH', body: JSON.stringify(body, null, 2) };
}

function translateDelete(sql) {
  const tokens = tokenize(sql);
  const fromIdx = findKeyword(tokens, 'FROM');
  const whereIdx = findKeyword(tokens, 'WHERE');
  const table = fromIdx !== -1 ? tokens[fromIdx + 1] : tokens[2];
  let keyFilter = '';
  if (whereIdx !== -1) {
    keyFilter = '(' + extractBetween(tokens, whereIdx + 1, tokens.length).join(' ').replace(/\s*=\s*/g, '=') + ')';
  }
  return { url: `/${table}${keyFilter}`, method: 'DELETE' };
}

export function translateSQL(sql) {
  try {
    const trimmed = sql.trim().replace(/;\s*$/, '');
    if (!trimmed) return { url: '', method: '', error: 'Please enter a SQL statement.' };
    const firstWord = trimmed.split(/\s+/)[0].toUpperCase();
    switch (firstWord) {
      case 'SELECT': return buildODataUrl(parseSelect(trimmed));
      case 'INSERT': return translateInsert(trimmed);
      case 'UPDATE': return translateUpdate(trimmed);
      case 'DELETE': return translateDelete(trimmed);
      default: return { url: '', method: '', error: `Unsupported SQL statement: ${firstWord}` };
    }
  } catch (e) {
    return { url: '', method: '', error: `Translation error: ${e.message}` };
  }
}

export function encodeODataUrl(url) {
  return url.replace(/'([^']+)'/g, (_, v) => "'" + encodeURIComponent(v) + "'").replace(/ /g, '%20');
}
