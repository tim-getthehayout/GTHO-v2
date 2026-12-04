// #437 PR B P2b — owner-only connect step behind the approve page (GO-A′ claim-first).
// Owner JWT required; service role inside, audited. Serves 503 unless GTHO_CONNECTOR_ENABLED=true
// and the client list and app origins are set (go-live #563).
import { createProvisionHandler } from '../../../src/features/connector/server/provision.js';
import { serveConnectorAdmin } from '../_shared/connector.js';
export { createProvisionHandler };

if (import.meta.main) serveConnectorAdmin('gtho-connector-provision', createProvisionHandler);
