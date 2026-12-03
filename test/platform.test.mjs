import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createApp } from '../src/server.mjs';
import { openDatabase } from '../src/db.mjs';
import { tashkentDate } from '../src/content.mjs';

test('public pages, OAuth, membership, privacy, moderation, missions, events and audit', async t => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), kid: 'integration-test' };
  const db = openDatabase(':memory:');
  const origin = 'http://localhost:3000';
  const env = { APP_ORIGIN: origin, GOOGLE_CLIENT_ID: 'google-test', GOOGLE_CLIENT_SECRET: 'test-google',
    TELEGRAM_CLIENT_ID: 'telegram-test', TELEGRAM_CLIENT_SECRET: 'test-telegram' };
  const codes = new Map();
  const fakeProvider = async (url, options) => {
    const target = new URL(url);
    if (target.pathname.endsWith('certs') || target.pathname.endsWith('jwks.json')) {
      return Response.json({ keys: [jwk] });
    }
    const provider = target.hostname === 'oauth.telegram.org' ? 'telegram' : 'google';
    const grant = codes.get(options.body.get('code'));
    assert.ok(grant);
    assert.equal(options.body.get('client_id'), env[provider.toUpperCase() + '_CLIENT_ID']);
    assert.equal(options.body.get('redirect_uri'), origin + '/auth/' + provider + '/callback');
    assert.match(options.body.get('code_verifier'), /^[A-Za-z0-9_-]{43}$/);
    if (provider === 'telegram') {
      assert.equal(options.headers.Authorization, 'Basic ' + Buffer.from('telegram-test:test-telegram').toString('base64'));
    }
    const claims = {
      ...(provider === 'google' ? { email: grant.email, email_verified: grant.verified, nonce: grant.nonce } :
        { preferred_username: grant.username }),
    };
    const id_token = await new SignJWT(claims).setProtectedHeader({ alg:'RS256',kid:jwk.kid })
      .setSubject(grant.subject).setIssuer(provider === 'google' ? 'https://accounts.google.com' : 'https://oauth.telegram.org')
      .setAudience(grant.audience || env[provider.toUpperCase() + '_CLIENT_ID']).setIssuedAt().setExpirationTime('5m').sign(privateKey);
    return Response.json({ id_token });
  };
  const { server } = createApp({ db, env, fetcher: fakeProvider });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  async function request(path, options = {}) {
    const { method = 'GET', cookie, body, requestOrigin = origin, status = 200, api = true } = options;
    const response = await fetch(base + (api ? '/api/' : '/') + path, {
      method,
      redirect:'manual',
      headers:{ ...(cookie ? { Cookie:cookie } : {}), Origin:requestOrigin, ...(body ? {'Content-Type':'application/json'} : {}) },
      ...(body ? { body:JSON.stringify(body) } : {}),
    });
    const result = response.headers.get('content-type')?.startsWith('application/json') ? await response.json() : null;
    assert.equal(response.status,status, path + ' ' + (result?.error || ''));
    return { result, response };
  }
  const get = async (path, cookie, status = 200) => (await request(path,{cookie,status})).result;
  const post = async (path, cookie, body, status = 201) => (await request(path,{cookie,body,status,method:'POST'})).result;
  const patch = async (path,cookie,body,status = 200) => (await request(path,{cookie,body,status,method:'PATCH'})).result;
  function cookieFrom(response,name) {
    return response.headers.getSetCookie().reverse().find(value => value.startsWith(name + '=') &&
      !value.includes('Max-Age=0'))?.split(';')[0];
  }
  let sequence = 0;
  async function authenticate(provider, grant, linkCookie, { fail = false, wrongState = false } = {}) {
    const start = await request('auth/' + provider + '/start' + (linkCookie ? '?link=1' : ''),
      { api:false,status:303,cookie:linkCookie });
    const target = new URL(start.response.headers.get('location'));
    const oauth = cookieFrom(start.response,'eco_oauth');
    assert.ok(oauth);
    assert.equal(target.searchParams.get('code_challenge_method'),'S256');
    const code = 'test-' + ++sequence;
    codes.set(code, { nonce:target.searchParams.get('nonce'),verified:true,...grant });
    const callback = 'auth/' + provider + '/callback?code=' + code + '&state=' + (wrongState ? 'different' : target.searchParams.get('state'));
    const cookie = [linkCookie,oauth].filter(Boolean).join('; ');
    const done = await request(callback,{api:false,status:303,cookie});
    if (fail) {
      assert.match(done.response.headers.get('location'), /^\/\?notice=/);
      assert.equal(cookieFrom(done.response,'eco_session'),undefined);
      return;
    }
    assert.match(done.response.headers.get('location'), /^\/#(profile|dashboard)$/);
    const session = cookieFrom(done.response,'eco_session');
    assert.ok(session);
    assert.ok(done.response.headers.getSetCookie().some(value => value.includes('HttpOnly; SameSite=Lax')));
    const replay = await request(callback,{api:false,status:303,cookie});
    assert.match(replay.response.headers.get('location'), /^\/\?notice=/);
    return session;
  }

  const html = await request('',{api:false});
  assert.match(await html.response.text(), /Eco Khwarizmi/);
  for (const file of ['style.css','app.mjs','ui.mjs','views.mjs','admin.mjs','health']) await request(file,{api:false});
  assert.deepEqual((await get('home')).missions,[]);
  assert.deepEqual((await get('home')).events,[]);
  await get('admin/stats',undefined,401);
  await get('profile',undefined,401);

  await authenticate('google',{subject:'spoof',email:'shahob0044@gmail.com',verified:false},null,{fail:true});
  await authenticate('google',{subject:'spoof',email:'shahob0044@gmail.com'},null,{fail:true,wrongState:true});
  await authenticate('google',{subject:'spoof',email:'shahob0044@gmail.com',audience:'wrong-app'},null,{fail:true});
  const owner = await authenticate('google',{subject:'owner',email:'shahob0044@gmail.com'});
  const alex = await authenticate('google',{subject:'alex',email:'alex@example.test'});
  const bea = await authenticate('google',{subject:'bea',email:'bea@example.test'});
  await authenticate('google',{subject:'duplicate',email:'alex@example.test'},null,{fail:true});
  const ownerInfo = (await get('session',owner)).user;
  const alexInfo = (await get('session',alex)).user;
  const beaInfo = (await get('session',bea)).user;
  assert.equal(ownerInfo.owner,true);
  assert.equal(alexInfo.owner,false);
  await request('profile',{method:'PATCH',cookie:alex,body:{},requestOrigin:'https://example.test',status:403});
  await patch('profile',alex,{first_name:'Alex',last_name:'Private',phone:'invalid',telegram_username:'alex01',membership:'External'},400);
  const fields = { last_name:'Private',phone:'+998 (90) 123-4567',telegram_username:'alex01',membership:'External' };
  await patch('profile',owner,{...fields,first_name:'Admin'});
  await patch('profile',alex,{...fields,first_name:'Alex',public_name:'Alex K',role:'Owner'});
  await patch('profile',bea,{...fields,first_name:'Bea',public_name:'Bea K',membership:'University',position:'Student',faculty:'Computing',year:2,group_name:'B2'});
  assert.equal((await get('profile',alex)).phone,'+998901234567');
  assert.equal((await get('profile',bea)).year,2);
  assert.equal((await get('community')).items.length,0);
  await get('admin/users/' + beaInfo.id,alex,403);
  await patch('admin/users/' + alexInfo.id,alex,{action:'roles',roles:[1]},403);
  const link = await authenticate('telegram',{subject:'tg-alex',username:'alex_id'},alex);
  assert.equal((await get('profile',link)).telegram_linked,1);
  assert.equal((await get('profile',link)).linked_username,'alex_id');
  await authenticate('telegram',{subject:'tg-alex',username:'alex_id'},bea,{fail:true});
  const linkedLogin = await authenticate('telegram',{subject:'tg-alex',username:'alex_id'});
  assert.equal((await get('session',linkedLogin)).user.id,alexInfo.id);
  const deniedLink = await request('auth/telegram/start?link=1',{api:false,status:303,cookie:linkedLogin});
  assert.match(deniedLink.response.headers.get('location'), /^\/\?notice=/);
  await authenticate('telegram',{subject:'unregistered-user',username:'no_account'},null,{fail:true});

  const registered = await request('auth/register',{method:'POST',body:{email:'password@example.test',password:'correct-horse-battery-staple'},status:201});
  const passwordCookie = cookieFrom(registered.response,'eco_session');
  assert.ok(passwordCookie);
  assert.equal((await get('session',passwordCookie)).user.canLinkTelegram,false);
  await request('auth/register',{method:'POST',body:{email:'password@example.test',password:'correct-horse-battery-staple'},status:409});
  await request('auth/login',{method:'POST',body:{email:'password@example.test',password:'incorrect-password'},status:401});
  const signedIn = await request('auth/login',{method:'POST',body:{email:'password@example.test',password:'correct-horse-battery-staple'}});
  assert.ok(cookieFrom(signedIn.response,'eco_session'));
  const linkedGoogle = await authenticate('google',{subject:'password-user-google',email:'password@example.test'});
  assert.equal((await get('session',linkedGoogle)).user.id,(await get('session',passwordCookie)).user.id);
  await request('auth/register',{method:'POST',body:{email:'weak@example.test',password:'short'},status:400});
  await request('auth/register',{method:'POST',body:{email:'shahob0044@gmail.com',password:'correct-horse-battery-staple'},status:403});

  for (const id of [alexInfo.id,beaInfo.id]) await patch('admin/users/' + id,owner,{action:'membership',status:'Approved'});
  const directory = await get('admin/users?faculty=comput&year=2',owner);
  assert.deepEqual(directory.items.map(row=>row.id),[beaInfo.id]);
  assert.equal((await get('admin/users/' + beaInfo.id,owner)).profile.group_name,'B2');
  const community = await get('community');
  assert.equal(community.items.length,2);
  assert.ok(community.items.every(row=>!('phone' in row) && !('email' in row) && !('faculty' in row)));
  await post('admin/roles',owner,{name:'Owner',permissions:[]},400);
  const role = await post('admin/roles',owner,{name:'Feedback coordinator',permissions:['review_feedback']});
  await patch('admin/users/' + beaInfo.id,owner,{action:'roles',roles:[role.id]});
  assert.deepEqual((await get('session',bea)).user.permissions,['review_feedback']);
  await get('admin/stats',bea,403);
  await get('admin/users/' + alexInfo.id,bea,403);

  const roleManager = await post('admin/roles',owner,{name:'Role manager',permissions:['manage_roles','manage_users']});
  await patch('admin/users/' + beaInfo.id,owner,{action:'roles',roles:[role.id,roleManager.id]});
  await get('admin/users?year=2',bea,403);
  const limitedDirectory = await get('admin/users',bea);
  assert.ok(limitedDirectory.items.every(row => row.membership === null && row.full_name === null));
  await patch('admin/roles/' + roleManager.id,bea,{name:'Role manager',permissions:['manage_roles','manage_users']},403);
  await post('admin/roles',bea,{name:'Escalation',permissions:['publish_missions']},403);
  const delegatedRole = await post('admin/roles',bea,{name:'Member support',permissions:['manage_users']});
  await request('admin/roles/' + delegatedRole.id,{method:'DELETE',cookie:bea});
  await patch('admin/users/' + alexInfo.id,bea,{action:'roles',roles:[roleManager.id]},403);

  const { id: feedback } = await post('feedback',link,{subject:'Glass collection',message:'Add a labeled collection point.',category:'Suggestion'});
  await get('feedback/' + feedback,bea,404);
  await patch('admin/feedback/' + feedback,bea,{status:'Under Review',message:'For the committee.',internal:true});
  await patch('admin/feedback/' + feedback,bea,{status:'Accepted',message:'We will discuss the site.',internal:false});
  const feedbackThread = await get('feedback/' + feedback,link);
  assert.equal(feedbackThread.status,'Accepted');
  assert.deepEqual(feedbackThread.responses.map(row=>row.message),['We will discuss the site.']);

  const mission = { title:'Test mission',description:'Test description',objectives:'Reduce litter',instructions:'Follow the route',
    category:'Campus',start_date:tashkentDate(),end_date:tashkentDate(),slot:1,requirements:'Sign in',outcomes:'A documented route',
    status:'Active',published:false };
  await post('missions',bea,mission,403);
  const created = await post('missions',owner,mission);
  await get('missions/' + created.id,undefined,404);
  await post('missions',owner,{...mission,slot:2});
  await post('missions',owner,mission,409);
  await post('missions',owner,{...mission,slot:3},400);
  const pub = await post('admin/roles',owner,{name:'Publisher',permissions:['publish_missions']});
  await patch('admin/users/' + beaInfo.id,owner,{action:'roles',roles:[role.id,pub.id]});
  await patch('missions/' + created.id,bea,{...mission,published:true},403);
  await patch('missions/' + created.id + '/publication',bea,{published:true});
  assert.equal((await get('home')).missions.length,1);
  await post('missions/' + created.id + '/rate',link,{stars:5},403);
  await post('missions/' + created.id + '/join',link,{});
  await post('missions/' + created.id + '/join',bea,{});
  await post('missions/' + created.id + '/rate',link,{stars:5},409);
  await post('missions/' + created.id + '/report',link,{report:'A complete route report.'});
  await patch('missions/' + created.id + '/participants/' + alexInfo.id,owner,{status:'Approved'});
  assert.equal((await get('missions/' + created.id,link)).participation.status,'Approved');
  assert.equal((await get('missions/' + created.id,bea)).participation.report,null);
  await patch('missions/' + created.id,owner,{...mission,status:'Completed',published:true,results:'Route completed.'});
  await post('missions/' + created.id + '/rate',link,{stars:5,comment:'Well organized.'});
  await post('missions/' + created.id + '/rate',link,{stars:4},409);
  await post('missions/' + created.id + '/rate',bea,{stars:3});
  assert.deepEqual((await get('missions/' + created.id)).summary,{count:2,average:4});
  const score = {contribution:5,cooperation:4,participation:5,responsibility:4};
  await post('community/' + alexInfo.id + '/rate',link,score,400);
  await post('community/' + beaInfo.id + '/rate',link,score);
  await post('community/' + beaInfo.id + '/rate',link,score,409);
  assert.deepEqual((await get('dashboard',bea)).reputation,{count:1,average:4.5});
  await patch('admin/ratings/' + beaInfo.id,owner,{rater_id:alexInfo.id,hidden:true});
  assert.equal((await get('dashboard',bea)).reputation.count,0);

  const event = {title:'Test event',description:'A campus meeting',event_date:tashkentDate(),start_time:'18:30',
    location:'Campus hall',organizer:'Ecology club',registration:'Contact club',status:'Draft',published:false};
  const evt = await post('events',owner,event);
  await get('events/' + evt.id,undefined,404);
  await patch('events/' + evt.id,owner,{...event,status:'Upcoming',published:true});
  assert.equal((await get('events')).items[0].id,evt.id);
  await patch('events/' + evt.id,owner,{...event,status:'Archived',published:false});
  assert.equal((await get('events')).items.length,0);
  await request('events/' + evt.id,{method:'DELETE',cookie:owner});

  const rank = await post('admin/ranks',owner,{name:'Team lead',level:10});
  await post('rank-requests',link,{rank_id:rank.id,explanation:'Coordinated the route.'});
  const requestId = (await get('admin/rank-requests',owner)).items[0].id;
  await patch('admin/rank-requests/' + requestId,bea,{status:'Approved'},403);
  await patch('admin/rank-requests/' + requestId,owner,{status:'Approved'});
  assert.equal((await get('profile',link)).rank,'Team lead');
  const approved = (await get('admin/rank-requests',owner)).items[0];
  assert.equal(approved.reviewed_by,ownerInfo.id);
  assert.ok(approved.reviewed_at);
  await patch('admin/users/' + alexInfo.id,owner,{action:'recognition',title:'Route lead'});
  assert.equal((await get('dashboard',link)).achievements[0].title,'Route lead');
  await patch('admin/users/' + alexInfo.id,owner,{action:'suspension',suspended:true});
  assert.equal((await get('session',link)).user,null);
  await patch('admin/users/' + alexInfo.id,owner,{action:'suspension',suspended:false});
  assert.equal((await get('admin/stats',owner)).registered,3);
  assert.ok((await get('admin/audit',owner)).items.some(row=>row.action === 'rank.approved'));
});
