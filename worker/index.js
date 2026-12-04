import {maintenance} from '../lib/maintenance.js';
export default {
  async scheduled(_event, env){
    await maintenance(env.DB);
  }
};
