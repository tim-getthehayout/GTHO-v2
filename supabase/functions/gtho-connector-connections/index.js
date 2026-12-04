// #437 PR B P2c — Connected assistants list (with the Auth-revoke retry) and Disconnect.
// Owner/admin JWT required; service role inside, audited. Serves 503 unless configured (#563).
import { createConnectionsHandler } from '../../../src/features/connector/server/connections.js';
import { serveConnectorAdmin } from '../_shared/connector.js';
export { createConnectionsHandler };

if (import.meta.main) serveConnectorAdmin('gtho-connector-connections', createConnectionsHandler);
