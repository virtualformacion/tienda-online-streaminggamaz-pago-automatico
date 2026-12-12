import {connect} from 'cloudflare:sockets';
import {mailboxes} from '../../lib/mailboxes.js';

export const onRequest=context=>mailboxes(context,connect);
