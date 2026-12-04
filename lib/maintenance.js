import {expire,now,statement} from './core.js';

export async function maintenance(db){
  await expire(db);
  await db.batch([
    statement(db,'DELETE FROM sessions WHERE expires<=?',now()),
    statement(db,'DELETE FROM auth_limits WHERE until<=?',now())
  ]);
}
