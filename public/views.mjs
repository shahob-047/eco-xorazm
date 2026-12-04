import { api, e, button, empty, page, notice, submit, actionForm, field, hidden, badge, panel, detail, dataList, formatDate, pagination, list } from './ui.mjs';

const joinLink = session => session.user ? '#dashboard' : '#login';
const joinLabel = session => session.user ? 'Open your dashboard' : 'Join the club';
const universities = [['University', 'Al-Khwarizmi University member'], ['External', 'External member']];
const positions = ['Student', 'Teacher', 'University Staff', 'Other'];
export const feedbackCategories = ['Complaint', 'Suggestion', 'General feedback', 'Improvement idea'];
export const feedbackStates = ['Submitted', 'Under Review', 'Accepted', 'Rejected', 'Resolved'];
const ratingFields = [['contribution', 'Contribution'], ['cooperation', 'Cooperation'], ['participation', 'Participation'], ['responsibility', 'Responsibility']];
const stars = [1, 2, 3, 4, 5].map(i => [i, i + (i === 1 ? ' star' : ' stars')]);
const googleSignInButton = () => `<a class="button google-signin" href="/auth/google/start">
  <span class="google-mark" aria-hidden="true">G</span><span>Continue with Google</span></a>`;

function intro() {
  return `<div class="cols intro"><div><span class="eyebrow">About the club</span><h2>Student-led. Rooted in our campus.</h2>
    <p>Eco Khwarizmi is the ecology club of Al-Khwarizmi University. We bring students, university staff, and community members together through environmental projects and campus events.</p>
    <div class="buttons">${button('Meet the club', '#about')}</div></div>
    <div class="panels"><article><strong>Learn with purpose</strong><p>Explore how everyday decisions shape our local environment.</p></article>
    <article><strong>Act together</strong><p>Join campus missions and share what your team discovers.</p></article>
    <article><strong>Grow sustainably</strong><p>Help the club build practices that can last beyond a single event.</p></article></div></div>`;
}

function card(row, type) {
  const date = type === 'missions' ? row.start_date : row.event_date;
  return `<article class="card">${row.image_url ? `<img class="card-image" src="${e(row.image_url)}" loading="lazy" referrerpolicy="no-referrer" alt="">` : ''}
    ${badge(row.status)}<h3><a href="#${type}/${row.id}">${e(row.title)}</a></h3>
    <p>${e(formatDate(date))}${row.location ? ' · ' + e(row.location) : ''}</p>
    <p>${e(row.description.length > 180 ? row.description.slice(0, 177) + '…' : row.description)}</p></article>`;
}

function cards(rows, type) {
  if (rows.length) return '<div class="grid">' + rows.map(row => card(row, type)).join('') + '</div>';
  return type === 'missions'
    ? empty('No missions published yet', 'New missions will appear here when they open.', '✧')
    : empty('No upcoming events', 'Check back when the club publishes its next event.', '◇');
}

export async function home(session) {
  const data = await api('home');
  const metrics = [
    ['members', 'Approved members'], ['completed', 'Completed missions'],
    ['contributions', 'Mission participations'], ['upcoming', 'Upcoming events'],
  ];
  return `<section class="hero ${session.brand.campus ? 'campus' : ''}">
    <div aria-hidden="true" class="hero-lines"><i style="--top:-54%;--left:-40%;--angle:22deg"></i>
      <i style="--top:15%;--left:68%;--angle:-27deg"></i><i style="--top:78%;--left:8%;--angle:12deg"></i></div>
    <div class="shell hero-inner"><div class="hero-kicker">Al-Khwarizmi University · Ecology Club</div>
      <h1>A greener future <em>starts with us.</em></h1>
      <p>We bring students and our community together to care for the environment and make our campus a greener place to learn and grow.</p>
      <div class="buttons">${button(session.user ? 'Open your dashboard' : 'Become a volunteer', joinLink(session), true)}
        ${button('Discover our mission', '#about')}</div>
      <div class="hero-values"><span>Learn with purpose</span><span>Act together</span><span>Grow sustainably</span></div>
    </div></section>
    <div class="stat-strip"><div class="shell metrics" aria-label="Club statistics">${metrics.map(([key, label]) =>
      `<div class="metric"><strong>${e(data.stats[key])}</strong><span>${e(label)}</span></div>`).join('')}</div></div>
    <section class="section"><div class="shell">${intro()}</div></section>
    <section class="section"><div class="shell"><div class="section-header"><div><h2>Monthly missions</h2><p>Take part in campus projects and share the work you do.</p></div>
      ${button('View all missions', '#missions')}</div>${cards(data.missions, 'missions')}</div></section>
    <section class="section"><div class="shell"><div class="section-header"><div><h2>Upcoming events</h2><p>Find the next opportunities to meet the club and get involved.</p></div>
      ${button('View event calendar', '#events')}</div>${cards(data.events, 'events')}</div></section>
    <section class="section"><div class="shell cols"><div><h2>Environmental impact</h2><p>Mission results document what members accomplished and what the club learned.</p></div>
      <div class="panel flow"><h3>${e(data.stats.completed)} completed ${data.stats.completed === 1 ? 'mission' : 'missions'}</h3>
      <p>Browse completed missions for results and participant ratings.</p>${button('Browse mission results', '#missions')}</div></div></section>
    <section class="section"><div class="shell"><div class="join-box"><h2>Help make campus greener.</h2>
      <p>Join Eco Khwarizmi to participate in environmental missions and contribute ideas for the club.</p>
      <div class="buttons">${button(joinLabel(session), joinLink(session), true)}</div></div></div></section>`;
}

export function about(session) {
  return page('About Eco Khwarizmi', 'The ecology club of Al-Khwarizmi University.', `<div class="stack">${intro()}
    ${panel('Who can join?', '<p>Students, teachers, university staff, and external community members can apply. Complete your member profile to submit your application.</p>' + button(joinLabel(session), joinLink(session), true))}</div>`);
}

export function login(session, message = '') {
  if (session.user) return page('You are signed in', null, button('Open your dashboard', '#dashboard', true), { reading: true });
  return page('Welcome back', 'Sign in to your Eco Khwarizmi account.', `
    <section class="auth-card">
      <div class="auth-card-heading"><span class="auth-kicker">Member access</span><h2>Sign in</h2>
        <p>Pick up where you left off with the club.</p></div>
      ${message ? `<p class="notice error" role="alert">${e(message)}</p>` : ''}
      ${actionForm('auth/login','POST',field('email','Email address','',{type:'email',max:254,autocomplete:'email'}) +
        field('password','Password','',{type:'password',max:128,autocomplete:'current-password'}),'Sign in',{className:'auth-form'})}
      <a class="auth-quiet-link" href="#forgot-password">Forgot your password?</a>
      ${(session.providers.google || session.providers.telegram) ? `<div class="auth-divider"><span>or continue with</span></div>
        <div class="auth-providers">
          ${session.providers.google ? googleSignInButton() : '<p class="notice">Google sign-in is unavailable. Configure GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the server.</p>'}
          ${session.providers.telegram ? button('Sign in with Telegram', '/auth/telegram/start') : ''}
        </div>` : '<p class="notice">Google sign-in is unavailable. Configure GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the server.</p>'}
      <p class="auth-switch">New to the club? <a href="#register">Create an account</a></p>
    </section>`, { reading: true, className: 'auth-page' });
}

export function registration(session, message = '') {
  if (session.user) return page('You are signed in', null, button('Open your dashboard', '#dashboard', true), { reading: true });
  return page('Create your account', 'Join the Eco Khwarizmi community.', `
    <section class="auth-card">
      <div class="auth-card-heading"><span class="auth-kicker">Member access</span><h2>Create account</h2>
        <p>Your membership application will be reviewed after you complete your profile.</p></div>
      ${message ? `<p class="notice error" role="alert">${e(message)}</p>` : ''}
      ${actionForm('auth/register','POST',field('email','Email address','',{type:'email',max:254,autocomplete:'email'}) +
        field('password','Password','',{type:'password',max:128,minLength:12,autocomplete:'new-password'}) +
        field('confirm_password','Confirm password','',{type:'password',max:128,minLength:12,autocomplete:'new-password'}) +
        '<p class="muted">Use at least 12 characters.</p>','Create account',{className:'auth-form'})}
      ${session.providers.google ? `<div class="auth-divider"><span>or sign up with</span></div>
        <div class="auth-providers">${googleSignInButton()}</div>` : ''}
      <p class="auth-switch">Already have an account? <a href="#login">Sign in</a></p>
    </section>`, { reading: true, className: 'auth-page' });
}

export function forgotPassword(session, message = '') {
  return page('Reset your password', 'We’ll email a one-time code to the address on your account.', `
    <section class="auth-card">
      <div class="auth-card-heading"><span class="auth-kicker">Account recovery</span><h2>Forgot password?</h2>
        <p>Request a code, then use it below to set a new password. Codes expire after 10 minutes.</p></div>
      ${message ? `<p class="notice error" role="alert">${e(message)}</p>` : ''}
      ${session.providers.passwordRecovery
        ? `<div class="auth-recovery-steps">
            ${actionForm('auth/reset/request','POST',
              field('email','Email address','',{type:'email',max:254,autocomplete:'email'}),'Email me a code',{className:'auth-form'})}
            ${actionForm('auth/reset/confirm','POST',
              field('email','Email address','',{type:'email',max:254,autocomplete:'email'}) +
              field('code','8-digit reset code','',{max:8,autocomplete:'one-time-code'}) +
              field('new_password','New password','',{type:'password',max:128,minLength:12,autocomplete:'new-password'}),
              'Save new password',{className:'auth-form'})}
          </div>`
        : '<p class="notice">Password recovery is unavailable because email delivery is not configured. The site operator must set GMAIL_USER and GMAIL_APP_PASSWORD.</p>'}
      <p class="auth-switch"><a href="#login">Back to sign in</a></p>
    </section>`, { reading: true, className: 'auth-page' });
}

export async function content(session, type, parts, params) {
  if (!parts[1]) {
    const result = await api(type + '?' + params);
    const missions = type === 'missions';
    return page(missions ? 'Monthly missions' : 'Upcoming events', missions ? 'Explore up to two official missions each month and browse previous results.' :
      'Explore published Eco Khwarizmi events. Event times are shown in Tashkent time.',
      `<div class="stack">${cards(result.items, type)}${pagination(type, result, params)}</div>`);
  }
  const row = await api(type + '/' + Number(parts[1]));
  const image = row.image_url ? `<img class="card-image" src="${e(row.image_url)}" referrerpolicy="no-referrer" alt="">` : '';
  if (type === 'events') {
    return page(row.title, null, `<div class="panel flow">${badge(row.status)}${image}${detail(row.description)}
      ${dataList([['Date', formatDate(row.event_date)], ['Start time', row.start_time + ' (Tashkent time)'], ['Location', row.location], ['Organizer', row.organizer]])}
      ${row.registration ? panel('Registration', detail(row.registration)) : ''}</div>`, { reading: true, back: ['All events', '#events'] });
  }
  const action = 'missions/' + row.id;
  const participation = row.participation;
  const mayParticipate = session.user?.approved && session.user.registered;
  const summary = row.summary.count ? row.summary.average + ' out of 5 from ' + row.summary.count +
    (row.summary.count === 1 ? ' rating' : ' ratings') : 'No participant ratings yet.';
  const bars = stars.slice().reverse().map(([number, label]) => {
    const count = row.ratings.find(entry => entry.stars === number)?.count || 0;
    return `<div class="bar"><span>${e(label)}</span><progress aria-label="${e(label)}" value="${count}" max="${Math.max(1, row.summary.count)}"></progress><span>${count}</span></div>`;
  }).join('');
  return page(row.title, null, `<div class="stack"><div class="panel flow">${badge(row.status)}${image}${detail(row.description)}
      ${dataList([['Dates', formatDate(row.start_date) + ' to ' + formatDate(row.end_date)], ['Category', row.category]])}
      ${list([['Objectives',row.objectives], ['Instructions',row.instructions], ['Participation requirements',row.requirements], ['Expected outcomes',row.outcomes], ['Results',row.results]].filter(([, value]) => value),
        ([label, value]) => `<h3>${e(label)}</h3>${detail(value)}`)}
      ${row.materials_url ? `<a class="button" href="${e(row.materials_url)}" rel="noreferrer">Supporting materials</a>` : ''}</div>
    ${row.status === 'Active' && !participation ? panel('Participation', mayParticipate ? actionForm(action + '/join','POST','','Join mission') :
      button(session.user ? 'View membership status' : 'Sign in to participate', joinLink(session), true)) : ''}
    ${participation ? panel('Your participation', dataList([['Joined', formatDate(participation.joined_at)], ['Report status', participation.status], ['Your rating', participation.stars]]) +
      ((!participation.status || participation.status === 'Rejected') && ['Active','Completed'].includes(row.status) && mayParticipate
        ? actionForm(action + '/report', 'POST', field('report', 'Contribution report', participation.report, { type:'textarea', max:5000 }), 'Submit report') : '')) : ''}
    ${['Completed','Archived'].includes(row.status) ? panel('Participant ratings', detail(summary) + bars +
      (participation && !participation.stars && mayParticipate ? actionForm(action + '/rate', 'POST',
        '<p>Consider the mission’s outcome, organization, value, and benefits.</p>' + field('stars','Overall rating','',{list:stars,numeric:true}) +
        field('comment','Comment',null,{type:'textarea',optional:true,max:1500}), 'Submit rating') : '')) : ''}</div>`,
    { reading: true, back: ['All missions', '#missions'] });
}

export async function community(session, params) {
  const result = await api('community?' + params);
  const search = `<form data-search="community" class="panel">${field('q','Search public display names',params.get('q'),{optional:true,max:100})}
    <div>${submit('Search')}</div></form>`;
  const body = result.items.length ? '<div class="grid">' + result.items.map(row => `<article class="card">
    <h3>${e(row.public_name)}</h3>${badge(row.rank)}<p>${row.count ? e(row.average) + ' out of 5 · ' + e(row.count) + ' ratings' : 'No ratings yet'}</p>
    ${session.user?.approved && session.user.id !== row.id ? `<details><summary>Rate this member</summary>
    ${actionForm('community/' + row.id + '/rate', 'POST', '<p>Rate members who completed a mission with you.</p>' +
      ratingFields.map(([name, label]) => field(name, label, '', {list:stars,numeric:true})).join(''), 'Submit rating')}</details>` : ''}</article>`).join('') + '</div>'
    : empty('No members found', 'Public profiles appear here when members choose a display name.');
  return page('Community', 'Find club members who have chosen to display their profile publicly.', `<div class="stack">${search}${body}${pagination('community', result, params)}</div>`);
}

export async function feedback(session, id) {
  if (!session.user) return page('Feedback & suggestions', 'Sign in to send feedback and follow the club’s response.', button('Sign in', '#login', true), { reading:true });
  if (!session.user.registered) return page('Feedback & suggestions', 'Complete your profile to send feedback.', button('Complete your profile', '#profile', true), { reading:true });
  if (id) {
    const item = await api('feedback/' + Number(id));
    return page(item.subject, null, `<div class="panel flow">${badge(item.status)}${detail(item.message)}
      ${dataList([['Category',item.category],['Submitted',formatDate(item.created_at)]])}
      <h2 class="subhead">Responses</h2>${list(item.responses, response => detail(response.message) +
      `<small>${e(formatDate(response.created_at))}</small>`, 'No response yet.')}</div>`, { reading:true, back:['All feedback','#feedback'] });
  }
  const data = await api('dashboard');
  return page('Feedback & suggestions', 'Share ideas, concerns, or feedback with the club administration.', `<div class="stack">
    ${panel('New submission',actionForm('feedback','POST',field('category','Category','',{list:feedbackCategories}) +
      field('subject','Subject','',{max:160}) + field('message','Message','',{type:'textarea',max:5000}), 'Send feedback'))}
    ${panel('Your submissions',list(data.feedback,row=>`<a class="link" href="#feedback/${row.id}">${e(row.subject)}</a> ${badge(row.status)}`, 'You haven’t submitted feedback yet.'))}</div>`, { reading:true });
}

export async function dashboard(session) {
  if (!session.user) return login(session);
  if (!session.user.registered) return profileView(session, 2, null);
  const data = await api('dashboard');
  const p = data.profile;
  const state = p.membership_state === 'Pending' ? 'Your membership application is awaiting review.' :
    p.membership_state === 'Rejected' ? 'The club declined your membership application.' : 'Your membership is approved.';
  const profile = dataList([['Membership', p.membership === 'University' ? 'Al-Khwarizmi University member' : 'External member'],
    ['Role', session.user.owner ? ['Owner', ...data.roles].join(', ') : data.roles.join(', ') || 'Member'], ['Rank', p.rank],
    ['Reputation', data.reputation.count ? data.reputation.average + ' out of 5 from ' + data.reputation.count + ' ratings' : 'No ratings yet']]);
  const requests = list(data.requests, row => `<strong>${e(row.requested)}</strong> ${badge(row.status)}${detail(row.explanation)}
    <p class="muted">${e(formatDate(row.created_at))}</p>`, 'No rank requests submitted.');
  const requestForm = data.options.length && p.membership_state === 'Approved' && !data.requests.some(row => row.status === 'Pending')
    ? actionForm('rank-requests','POST',field('rank_id','Requested rank','',{list:data.options.map(rank => [rank.id,rank.name]),numeric:true}) +
      field('explanation','Achievements and contributions','',{type:'textarea',max:5000}), 'Request advancement') : '';
  return page('Your dashboard', 'Welcome, ' + p.first_name + '.', `<div class="stack"><div class="buttons">${button('Edit your profile','#profile')}
    ${button('Feedback & suggestions','#feedback')}${session.user.permissions.length ? button('Administration','#admin') : ''}
    <form data-api="logout" data-method="POST" data-after="#home">${submit('Sign out',false)}${notice}</form></div>
    <p class="notice">${e(state)}</p><div class="grid">${panel('Your membership', profile)}
      ${panel('Notifications',list(data.notifications, row => `<p>${row.read_at ? '' : badge('New') + ' '}${e(row.message)}</p>`, 'You’re up to date.') +
        (data.notifications.some(row => !row.read_at) ? actionForm('notifications','PATCH','','Mark all as read',{primary:false}) : ''))}</div>
    ${panel('Mission history',list(data.missions, row => `${row.published ? `<a class="link" href="#missions/${row.id}">${e(row.title)}</a>` : `<strong>${e(row.title)}</strong>`}
      <p>${e(row.status)} · Joined ${e(formatDate(row.joined_at))}${row.report_status ? ' · Report ' + e(row.report_status.toLowerCase()) : ''}</p>`, 'You haven’t joined any missions yet.'))}
    ${panel('Achievements & recognitions',list(data.achievements,row=>`<strong>${e(row.title)}</strong>${row.description ? detail(row.description) : ''}`, 'No recognitions have been recorded.'))}
    ${panel('Feedback history',list(data.feedback,row=>`<a class="link" href="#feedback/${row.id}">${e(row.subject)}</a> ${badge(row.status)}`, 'You haven’t sent any feedback yet.'))}
    ${panel('Rank advancement',requests + requestForm)}</div>`);
}

export async function profileView(session, step, draft) {
  if (!session.user) return login(session);
  const profile = await api('profile');
  const fields = { ...profile, telegram_username: profile.telegram_username || profile.linked_username, ...draft };
  const editing = session.user.registered;
  const current = step || (editing ? 0 : 2);
  const visible = position => fields.membership === 'University' && (!position || fields.position === position);
  const basics = field('first_name','First name',fields.first_name,{max:80,autocomplete:'given-name'}) +
    field('last_name','Last name',fields.last_name,{max:80,autocomplete:'family-name'}) +
    field('phone','Phone number with country code',fields.phone,{type:'tel',max:40,autocomplete:'tel'}) +
    field('telegram_username','Telegram username',fields.telegram_username,{max:33}) +
    field('email_view','Verified Google email',profile.email,{type:'email',readonly:true}) +
    field('public_name','Public display name (optional)',fields.public_name,{optional:true,max:60});
  const membership = field('membership','Membership',fields.membership,{list:universities}) +
    `<div class="fields wide" data-university${visible() ? '' : ' hidden'}>
    ${field('position','University position',fields.position,{list:positions})}${field('faculty','Faculty',fields.faculty,{max:150})}
    <div class="fields wide" data-student${visible('Student') ? '' : ' hidden'}>
    ${field('year','Academic year',fields.year,{type:'number',min:1,maxValue:10})}${field('group_name','Group',fields.group_name,{max:80})}</div></div>`;
  const review = dataList([['Name', fields.first_name + ' ' + fields.last_name], ['Phone',fields.phone],
    ['Telegram',fields.telegram_username], ['Google email',profile.email], ['Membership',universities.find(([key]) => key === fields.membership)?.[1]],
    ['Position',visible() ? fields.position : null], ['Faculty',visible() ? fields.faculty : null], ['Academic year',visible('Student') ? fields.year : null],
    ['Group',visible('Student') ? fields.group_name : null], ['Public display name',fields.public_name]]);
  const steps = ['Authentication','Personal information','Membership','Review'].map((label,index) =>
    `<li${index + 1 === current ? ' aria-current="step"' : ''}>${e(label)}</li>`).join('');
  const link = profile.telegram_linked ? 'Change linked Telegram account' : 'Link your Telegram account';
  return page(editing ? 'Your profile' : 'Complete registration', editing ? 'Manage your membership details and connected accounts.' : 'Tell us about yourself to apply for membership.', `
    <div class="panel flow">${current ? `<ol class="steps">${steps}</ol>` : ''}
    <form data-profile-step="${current}"><div class="fields">
      ${current === 0 ? basics + membership : current === 2 ? basics : current === 3 ? membership : `<div class="wide">${review}</div>`}
      </div>${notice}<div class="buttons">${current >= 3 ? '<button type="button" class="button" data-step-back>Back</button>' : ''}
      ${submit(current === 0 ? 'Save profile' : current === 4 ? 'Submit application' : 'Continue')}</div></form></div>
    ${current === 0 || current === 2 ? '<div class="panel flow" style="margin-top:16px"><h2 class="subhead">Telegram account</h2>' +
      detail(profile.telegram_linked ? 'Telegram connected' + (profile.linked_username ? ' as @' + profile.linked_username : '') + '.' : 'You can link Telegram as another way to sign in.') +
      (session.providers.telegram ? (session.user.canLinkTelegram ? button(link,'/auth/telegram/start?link=1') : button('Sign in with Google to manage the link','/auth/google/start')) : detail('Telegram linking is awaiting configuration.')) + '</div>' : ''}
    ${editing ? '' : '<div class="buttons" style="margin-top:16px">' + actionForm('logout','POST','','Sign out',{after:'#home',primary:false}) + '</div>'}`,
    { reading:true,back:editing ? ['Your dashboard','#dashboard'] : null });
}
