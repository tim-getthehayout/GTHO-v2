// #437 PR B P2b + #653 — owner-only connect steps behind the approve page (GO-A′ claim-first):
// inspect (Continue) then approve or deny. Owner JWT required; service role inside, audited.
// Serves 503 unless GTHO_CONNECTOR_ENABLED=true and the app origins are set (go-live #563). The
// owner's own Approve is the client gate (#653); GTHO_CONNECTOR_CLIENT_DENY is an optional block list.
import { createProvisionHandler } from '../../../src/features/connector/server/provision.js';
import { serveConnectorAdmin } from '../_shared/connector.js';
export { createProvisionHandler };

if (import.meta.main) serveConnectorAdmin('gtho-connector-provision', createProvisionHandler);
