import { api, e, button, page, empty, actionForm, field, hidden, check, badge, panel, detail, dataList, formatDate, pagination, list, submit, notice } from './ui.mjs';
import { feedbackStates } from './views.mjs';

const labels = {
  manage_users:'Manage users', manage_roles:'Manage roles', publish_missions:'Publish missions',
  edit_missions:'Edit missions', manage_events:'Manage events', review_feedback:'Review feedback',
  approve_rank:'Approve ranks', view_statistics:'View statistics',
};
const tabs = [
  ['overview','Overview','view_statistics'],['users','Users','manage_users'],
  ['roles','Roles','manage_roles'],['missions','Missions',['edit_missions','publish_missions']],
  ['events','Events','manage_events'],['feedback','Feedback','review_feedback'],
  ['rank-requests','Rank requests','approve_rank'],['ranks','Ranks','owner'],
  ['ratings','Reputation review','owner'],['audit','Audit log','owner'],
];
const decisions = ['Approved','Rejected'];
const can = (user, permission) => permission === 'owner' ? user.owner : user.permissions.includes(permission);
const allowed = (user, permission) => [permission].flat().some(entry => can(user, entry));

function navigate(tabs, selected) {
  return '<nav class="tabs" aria-label="Administration sections">' + tabs.map(([key,label]) =>
    `<a class="button small" href="#admin/${key}"${key === selected ? ' aria-current="page"' : ''}>${e(label)}</a>`).join('') + '</nav>';
}

async function overview() {
  const stats = await api('admin/stats');
  const metrics = [
    ['registered','Registered users'],['university','University members'],['external','External members'],['active_users','Active sessions by user'],
    ['missions','Total missions'],['active_missions','Active missions'],['completed_missions','Completed missions'],
    ['upcoming_events','Upcoming events'],['pending_feedback','Pending feedback'],['pending_ranks','Pending rank requests'],
  ];
  const max = Math.max(1, ...stats.roles.map(role => role.count));
  return `<div class="stack"><div class="grid">${metrics.map(([key,label]) =>
    `<div class="panel metric"><strong>${e(stats[key])}</strong><span>${e(label)}</span></div>`).join('')}</div>
    ${panel('Users by organizational role', stats.roles.map(role => `<div class="bar"><span>${e(role.name)}</span>
    <progress aria-label="${e(role.name)}" value="${role.count}" max="${max}"></progress><strong>${role.count}</strong></div>`).join(''))}</div>`;
}

function membershipControls(id, row) {
  if (row.is_owner) return '';
  const path = 'admin/users/' + id;
  return `<div class="cols">${actionForm(path,'PATCH',hidden('action','membership') +
    field('status','Membership decision','',{list:decisions}), 'Save membership')}
    ${actionForm(path,'PATCH',hidden('action','suspension') + check('suspended','Suspend account',row.suspended), 'Set account status',{primary:false})}</div>`;
}

async function users(session, id, params) {
  const result = await api('admin/users?' + params);
  if (id) {
    if (!session.user.owner) return empty('Private profile', 'Complete profile details are available to the owner.');
    const detailRow = await api('admin/users/' + Number(id));
    const p = detailRow.profile;
    const account = detailRow.account;
    const after = '#admin/users';
    return `<div class="stack">${button('Back to users',after)}
      ${panel(p.first_name ? p.first_name + ' ' + p.last_name : 'User #' + id, dataList([
      ['Google email',p.email],['Phone',p.phone],['Telegram',p.telegram_username],['Linked Telegram',p.linked_username],
      ['Membership',p.membership],['Status',p.membership_state],['Public display name',p.public_name],
      ['Faculty',p.faculty],['Position',p.position],['Academic year',p.year],['Group',p.group_name],['Rank',p.rank],
      ['Created',formatDate(account.created_at)]]))}
      ${!account.is_owner && account.id !== session.user.id ? panel('Account management',membershipControls(id,account)) +
        panel('Assigned roles',actionForm('admin/users/' + id,'PATCH', hidden('action','roles') +
        result.roleOptions.map(role => check('roles',role.name,detailRow.roles.includes(role.id),role.id,true)).join(''), 'Save assignments')) +
        panel('Award recognition',actionForm('admin/users/' + id,'PATCH',hidden('action','recognition') +
        field('title','Recognition title','',{max:150}) + field('description','Description','',{type:'textarea',optional:true,max:3000}), 'Award recognition')) : ''}</div>`;
  }
  const filters = `<form class="panel" data-search="admin/users"><div class="fields">
    ${field('q',session.user.owner ? 'Name or member ID' : 'Display name or member ID',params.get('q'),{optional:true,max:100})}
    ${session.user.owner ? field('membership','Membership',params.get('membership'),{optional:true,list:['University','External'],placeholder:'Any membership'}) +
      field('faculty','Faculty',params.get('faculty'),{optional:true,max:150}) +
      field('year','Academic year',params.get('year'),{optional:true,type:'number',min:1,maxValue:10}) : ''}
    ${field('role','Organizational role',params.get('role'),{optional:true,list:result.roleOptions.map(row=>[row.id,row.name]),placeholder:'Any role'})}
    </div><div>${submit('Filter users')} ${button('Clear filters','#admin/users')}</div></form>`;
  return '<div class="stack">' + filters + panel('User directory', list(result.items, row =>
    `<h3>${e(row.full_name || row.public_name || 'User #' + row.id)}</h3><p>${session.user.owner ? e(row.membership || 'Registration incomplete') + ' · ' : ''}
      ${e(row.membership_state)}${row.suspended ? ' · Suspended' : ''}${row.roles ? ' · ' + e(row.roles) : ''}</p>
      ${session.user.owner ? button('Inspect user','#admin/users/' + row.id) :
        !row.is_owner && row.id !== session.user.id ? `<details><summary>Manage account</summary>${membershipControls(row.id,row)}</details>` : ''}`,
    'No users match those filters.')) + pagination('admin/users',result,params) + '</div>';
}

async function roles() {
  const result = await api('admin/roles');
  const form = role => actionForm('admin/roles' + (role ? '/' + role.id : ''), role ? 'PATCH' : 'POST',
    field('name','Role name',role?.name,{max:100,readonly:role?.required}) +
    result.permissions.map(key => check('permissions',labels[key],role?.permissions.includes(key),key)).join(''),
    role ? 'Update role' : 'Create role');
  return `<div class="stack">${panel('Create organizational role',form(null))}
    ${result.items.map(row => panel(row.name, row.editable ? form(row) + (!row.required ?
      actionForm('admin/roles/' + row.id,'DELETE','','Delete role',{primary:false}) : '') :
      detail(row.permissions.map(key => labels[key]).join(', ') || 'No permissions assigned.'))).join('')}</div>`;
}

const missionFields = [
  ['title','Title',{max:120}],['category','Category',{optional:true,max:70}],['start_date','Start date',{type:'date'}],
  ['end_date','End date',{type:'date'}],['slot','Monthly slot',{list:[[1,'Mission slot 1'],[2,'Mission slot 2']],numeric:true}],
  ['status','Status',{list:['Upcoming','Active','Completed','Archived']}],['description','Description',{type:'textarea',wide:true,max:4000}],
  ['objectives','Objectives',{type:'textarea',wide:true,max:4000}],['instructions','Instructions',{type:'textarea',wide:true,max:4000}],
  ['requirements','Participation requirements',{type:'textarea',wide:true,max:2000}],['outcomes','Expected outcomes',{type:'textarea',wide:true,max:2000}],
  ['results','Results',{type:'textarea',wide:true,optional:true,max:4000}],['image_url','Image URL',{type:'url',optional:true,max:2048}],
  ['materials_url','Supporting materials URL',{type:'url',optional:true,max:2048}],
];
const eventFields = [
  ['title','Title',{max:120}],['organizer','Organizer',{max:150}],['event_date','Date',{type:'date'}],
  ['start_time','Start time (Tashkent time)',{type:'time'}],['location','Location',{max:250}],
  ['status','Status',{list:['Draft','Upcoming','Ongoing','Completed','Cancelled','Archived']}],
  ['description','Description',{type:'textarea',wide:true,max:5000}],['image_url','Poster URL',{type:'url',optional:true,max:2048}],
  ['registration','Registration information',{type:'textarea',wide:true,optional:true,max:2000}],
];

async function manageContent(session, group, id, action, params) {
  const user = session.user;
  const mission = group === 'missions';
  const canEdit = !mission || can(user,'edit_missions');
  const canPublish = !mission || can(user,'publish_missions');
  const label = mission ? 'mission' : 'event';
  const route = 'admin/' + group;
  if (id && action === 'participants' && mission) {
    const result = await api(group + '/' + Number(id) + '/participants?' + params);
    return `<div class="stack"><div>${button('Back to missions','#' + route)}</div>
      ${panel('Mission participants',list(result.items,row => `<h3>${e(row.display_name)}</h3>
        <p>Joined ${e(formatDate(row.joined_at))}${row.status ? ' · Report ' + e(row.status.toLowerCase()) : ''}</p>
        ${row.report ? detail(row.report) : ''}${row.stars ? detail(row.stars + ' out of 5 stars') : ''}${row.comment ? detail(row.comment) : ''}
        ${actionForm(group + '/' + Number(id) + '/participants/' + row.user_id,'PATCH',
          field('status','Participation action','',{list:row.status === 'Submitted' ? [...decisions,'Remove'] : ['Remove']}), 'Update participation',{primary:false})}`,
        'No participants have joined this mission.'))}${pagination(route + '/' + Number(id) + '/participants',result,params)}</div>`;
  }
  const query = new URLSearchParams(params);
  if (mission && !canEdit) query.set('mode','publish');
  const result = await api(group + '/admin?' + query);
  const form = row => {
    if (row && mission && !canEdit) {
      return actionForm(group + '/' + row.id + '/publication','PATCH',check('published','Published',row.published),'Save publication');
    }
    const fields = mission ? missionFields : eventFields;
    return actionForm(group + (row ? '/' + row.id : ''),row ? 'PATCH' : 'POST',
      '<div class="fields">' + fields.map(([key,title,options]) =>
        field(key,title,row?.[key] ?? (key === 'status' ? (mission ? 'Upcoming' : 'Draft') : ''),options)).join('') + '</div>' +
        (canPublish ? check('published','Published',row?.published) : hidden('published',row?.published ? '1' : '0') +
          '<p>Your permission allows edits to the mission details.</p>'), row ? 'Save ' + label : 'Create ' + label);
  };
  const items = list(result.items, row => `<h3>${e(row.title)}</h3><p>${e(row.status)} · ${row.published ? 'Published' : 'Unpublished'}
    · ${e(formatDate(row.start_date || row.event_date))}${mission ? ' · Slot ' + e(row.slot) : ''}</p>
    <details><summary>${mission && !canEdit ? 'Publication' : 'Edit ' + label}</summary>${form(row)}</details>
    ${mission && canEdit ? button('Participants and ratings','#' + route + '/' + row.id + '/participants') : ''}
    ${!mission ? `<details><summary>Delete event</summary>${actionForm(group + '/' + row.id,'DELETE','','Confirm deletion',{primary:false})}</details>` : ''}`,
    'No ' + group + ' have been created.');
  return `<div class="stack">${canPublish ? `<details class="panel"><summary>Create ${label}</summary>${form(null)}</details>` : ''}
    ${panel(mission ? 'Manage monthly missions' : 'Manage events',items)}${pagination(route,result,params)}</div>`;
}

async function feedback(id, params) {
  if (id) {
    const row = await api('admin/feedback/' + Number(id));
    return `<div class="stack"><div>${button('Back to feedback','#admin/feedback')}</div>
      ${panel(row.subject, badge(row.status) + detail(row.message) + dataList([['Category',row.category],['Sender ID',row.user_id],['Date',formatDate(row.created_at)]]))}
      ${panel('Responses and internal notes',list(row.responses,item => badge(item.internal ? 'Internal note' : 'Response') + detail(item.message), 'No responses yet.'))}
      ${panel('Review submission',actionForm('admin/feedback/' + row.id,'PATCH',field('status','Status',row.status,{list:feedbackStates}) +
        field('message','Response or note','',{type:'textarea',optional:true,max:5000}) + check('internal','Keep this message as an internal note',false), 'Save review'))}</div>`;
  }
  const result = await api('admin/feedback?' + params);
  return `<div class="stack">${panel('Feedback queue',list(result.items,row=>`<a class="link" href="#admin/feedback/${row.id}">${e(row.subject)}</a> ${badge(row.status)}
    <p>${e(row.category)} · ${e(formatDate(row.created_at))}</p>`,'No feedback received.'))}${pagination('admin/feedback',result,params)}</div>`;
}

async function ranks() {
  const result = await api('admin/ranks');
  return `<div class="stack">${panel('Create a rank',actionForm('admin/ranks','POST',field('name','Rank name','',{max:90}) +
    field('level','Rank level','',{type:'number',min:1,maxValue:1000}), 'Create rank'))}
    ${panel('Organizational ranks',list(result.items,row=>`<strong>${e(row.name)}</strong><p>Level ${e(row.level)}</p>`))}</div>`;
}

async function requests(params) {
  const result = await api('admin/rank-requests?' + params);
  return `<div class="stack">${panel('Rank advancement requests',list(result.items,row=>`<h3>${e(row.applicant)}</h3>
    ${badge(row.status)}${dataList([['Current rank',row.current_rank],['Requested rank',row.requested],
      ['Application date',formatDate(row.created_at)],['Reviewed by',row.reviewed_by],['Reviewed on',formatDate(row.reviewed_at)]])}
    ${detail(row.explanation)}${row.status === 'Pending' ? actionForm('admin/rank-requests/' + row.id,'PATCH',
      field('status','Decision','',{list:decisions}),'Save decision') : ''}`, 'No rank requests submitted.'))}${pagination('admin/rank-requests',result,params)}</div>`;
}

async function ratings(params) {
  const result = await api('admin/ratings?' + params);
  return `<div class="stack">${panel('Member ratings',list(result.items,row=>`<strong>Member #${e(row.rater_id)} rated member #${e(row.recipient_id)}</strong>
    ${dataList([['Contribution',row.contribution],['Cooperation',row.cooperation],['Participation',row.participation],
      ['Responsibility',row.responsibility],['Ratings on this day',row.daily_ratings],['Reciprocal',row.reciprocal ? 'Yes' : 'No'],
      ['Date',formatDate(row.created_at)]])}
    ${actionForm('admin/ratings/' + row.recipient_id,'PATCH',hidden('rater_id',row.rater_id,true) +
      check('hidden','Hide from reputation score',row.hidden),'Update visibility',{primary:false})}`, 'No ratings to review.'))}${pagination('admin/ratings',result,params)}</div>`;
}

async function audit(params) {
  const result = await api('admin/audit?' + params);
  return `<div class="stack">${panel('Audit history',list(result.items,row=>`<strong>${e(row.action.replaceAll('.', ' ').replaceAll('_',' '))}</strong>
    <p>Actor #${e(row.actor_id)} · ${e(row.entity.replaceAll('_',' '))} #${e(row.entity_id)} · ${e(formatDate(row.created_at))}</p>
    ${row.detail ? detail(row.detail) : ''}`, 'No audited actions.'))}${pagination('admin/audit',result,params)}</div>`;
}

export async function administration(session, parts, params) {
  const user = session.user;
  const menu = user ? tabs.filter(([, ,permission]) => allowed(user,permission)) : [];
  if (!menu.length) return page('Administration', 'Sign in with an authorized account to access administration.', button('Back to home','#home'), { reading:true });
  const [, requested, id, action] = parts;
  const tab = menu.find(([key]) => key === requested) || menu[0];
  const key = tab[0];
  let body;
  if (key === 'overview') body = await overview();
  if (key === 'users') body = await users(session,id,params);
  if (key === 'roles') body = await roles();
  if (key === 'missions' || key === 'events') body = await manageContent(session,key,id,action,params);
  if (key === 'feedback') body = await feedback(id,params);
  if (key === 'rank-requests') body = await requests(params);
  if (key === 'ranks') body = await ranks();
  if (key === 'ratings') body = await ratings(params);
  if (key === 'audit') body = await audit(params);
  return page(key === 'overview' ? 'Administration' : tab[1], null, navigate(menu,key) + body,
    { kicker:key === 'overview' ? null : 'Administration' });
}
