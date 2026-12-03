export const e = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export async function api(path, method = 'GET', data = {}) {
  const res = await fetch('/api/' + path, {
    method,
    ...(method !== 'GET' && method !== 'DELETE' ? {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    } : {}),
  });
  const body = await res.json();
  if (!res.ok) throw Object.assign(new Error(body.error || 'The request could not be completed.'), { status: res.status });
  return body;
}

export function button(label, href, primary = false) {
  return `<a class="button${primary ? ' button-primary' : ''}" href="${e(href)}">${e(label)}</a>`;
}

export function submit(label, primary = true) {
  return `<button type="submit" class="button${primary ? ' button-primary' : ''}">${e(label)}</button>`;
}

export function empty(title, copy, icon = '✧') {
  return `<div class="empty"><span class="empty-icon" aria-hidden="true">${e(icon)}</span>
    <div><h3>${e(title)}</h3><p>${e(copy)}</p></div></div>`;
}

export function page(title, subtitle, body, options = {}) {
  return `<div class="page${options.className ? ' ' + e(options.className) : ''}"><div class="shell ${options.reading ? 'reading' : ''}">
    <div class="page-title">${options.back ? button(options.back[0], options.back[1]) : ''}
    ${options.kicker ? `<span class="eyebrow">${e(options.kicker)}</span>` : ''}
    <h1>${e(title)}</h1>${subtitle ? `<p>${e(subtitle)}</p>` : ''}</div>${body}</div></div>`;
}

export const notice = '<p class="notice error" data-form-error role="alert"></p>';

export function actionForm(path, method, fields, label, options = {}) {
  return `<form${options.className ? ` class="${e(options.className)}"` : ''} data-api="${e(path)}" data-method="${e(method)}"${options.after ? ` data-after="${e(options.after)}"` : ''}>
    ${fields}${notice}<div class="buttons">${submit(label, options.primary !== false)}</div></form>`;
}

export function readForm(form) {
  const data = {};
  for (const element of form.elements) {
    if (!element.name || element.disabled || element.type === 'submit') continue;
    if (element.type === 'checkbox') {
      if (element.dataset.multi) {
        data[element.name] ||= [];
        if (element.checked) data[element.name].push(element.dataset.num ? Number(element.value) : element.value);
      } else data[element.name] = element.checked;
    } else {
      data[element.name] = element.type === 'number' || element.dataset.num ? Number(element.value) : element.value;
    }
  }
  return data;
}

export function field(name, label, value, options = {}) {
  const start = `<label class="${options.wide ? 'wide' : ''}">${e(label)}`;
  const required = options.optional ? '' : ' required';
  const length = options.max ? ` maxlength="${options.max}"` : '';
  const minLength = options.minLength ? ` minlength="${options.minLength}"` : '';
  const type = options.type || 'text';
  if (type === 'textarea') return `${start}<textarea name="${e(name)}"${required}${length}>${e(value)}</textarea></label>`;
  if (options.list) {
    return `${start}<select name="${e(name)}"${required}${options.numeric ? ' data-num="1"' : ''}>
      <option value="">${e(options.placeholder || 'Choose an option')}</option>
      ${options.list.map(entry => {
        const [id, label] = Array.isArray(entry) ? entry : [entry, entry];
        return `<option value="${e(id)}"${String(id) === String(value) ? ' selected' : ''}>${e(label)}</option>`;
      }).join('')}</select></label>`;
  }
  return `${start}<input name="${e(name)}" type="${e(type)}" value="${e(value)}"${required}${length}
    ${minLength}
    ${options.readonly ? 'readonly' : ''} ${options.autocomplete ? `autocomplete="${e(options.autocomplete)}"` : ''}
    ${options.min != null ? `min="${options.min}"` : ''} ${options.maxValue != null ? `max="${options.maxValue}"` : ''}></label>`;
}

export function check(name, label, checked, value, numeric = false) {
  return `<label class="check"><input type="checkbox" name="${e(name)}"${checked ? ' checked' : ''}
    ${value != null ? ` value="${e(value)}" data-multi="1"` : ''}${numeric ? ' data-num="1"' : ''}> ${e(label)}</label>`;
}

export const hidden = (name, value, numeric = false) =>
  `<input type="hidden" name="${e(name)}" value="${e(value)}"${numeric ? ' data-num="1"' : ''}>`;
export const badge = label => `<span class="label">${e(label)}</span>`;
export const panel = (title, body) => `<section class="panel flow"><h2 class="subhead">${e(title)}</h2>${body}</section>`;
export const detail = value => `<p class="detail">${e(value)}</p>`;
export const dataList = entries => '<dl>' + entries.filter(([, val]) => val != null && val !== '')
  .map(([label, value]) => `<dt>${e(label)}</dt><dd>${e(value)}</dd>`).join('') + '</dl>';

export function formatDate(date) {
  if (!date) return '';
  const value = date.length === 10 ? date + 'T12:00:00Z' : date.replace(' ', 'T') + (date.includes('Z') ? '' : 'Z');
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Asia/Tashkent' }).format(new Date(value));
}

export function pagination(route, result, params = new URLSearchParams()) {
  const jump = (label, to) => {
    const options = new URLSearchParams(params);
    options.set('page', to);
    return button(label, '#' + route + '?' + options.toString());
  };
  return result.page > 1 || result.more ? `<nav class="buttons" aria-label="Pagination">
    ${result.page > 1 ? jump('Previous page', result.page - 1) : ''}
    <span class="muted">Page ${e(result.page)}</span>${result.more ? jump('Next page', result.page + 1) : ''}</nav>` : '';
}

export function list(rows, html, message) {
  return rows.length ? rows.map(row => `<div class="item">${html(row)}</div>`).join('') : `<p>${e(message)}</p>`;
}

export function statusForm(path, name, label, options, action) {
  return actionForm(path, 'PATCH', (action ? hidden('action', action) : '') + field(name, label, '', { list: options }), 'Save decision');
}
