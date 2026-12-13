import {connect} from 'cloudflare:sockets';
import {profileAlerts} from '../../lib/profile-alerts.js';

export const onRequest=context=>profileAlerts(context,connect);
