import { spawn } from 'node:child_process';

let tunnelProcess = null;

/**
 * Checks if the local ngrok daemon is already running and has an active tunnel for target port.
 */
export async function isTunnelRunning(targetPort = 4000) {
    try {
        const res = await fetch('http://127.0.0.1:4040/api/tunnels', { signal: AbortSignal.timeout(1000) });
        if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data.tunnels) && data.tunnels.length > 0) {
                if (!targetPort) return true;
                return data.tunnels.some((t) => t.config?.addr?.includes(String(targetPort)));
            }
        }
    } catch {
        return false;
    }
    return false;
}

/**
 * Automatically ensures the ngrok tunnel is running in the background for the flow endpoint.
 */
export async function ensureFlowTunnel(
    domain = process.env.NGROK_DOMAIN || 'exponent-leotard-oat.ngrok-free.dev',
    port = process.env.API_PORT || 4000
) {
    if (await isTunnelRunning(port)) {
        console.log(`[FlowTunnel] Ngrok tunnel is already active for domain: https://${domain} -> localhost:${port}`);
        return true;
    }

    try {
        console.log(`[FlowTunnel] Starting background ngrok tunnel for ${domain} on port ${port}...`);
        const ngrokCmd = process.platform === 'win32' ? 'ngrok.cmd' : 'ngrok';
        tunnelProcess = spawn(ngrokCmd, ['http', String(port), `--domain=${domain}`], {
            shell: true,
            stdio: 'ignore',
        });

        tunnelProcess.on('error', (err) => {
            console.warn('[FlowTunnel] Ngrok spawn warning:', err.message);
        });

        // Ensure process cleanup when Node exits
        const cleanup = () => {
            if (tunnelProcess) {
                try {
                    tunnelProcess.kill();
                } catch {}
                tunnelProcess = null;
            }
        };
        process.once('exit', cleanup);
        process.once('SIGINT', cleanup);
        process.once('SIGTERM', cleanup);

        // Wait up to 3 seconds for tunnel to become active
        for (let i = 0; i < 6; i++) {
            await new Promise((r) => setTimeout(r, 500));
            if (await isTunnelRunning()) {
                console.log(`[FlowTunnel] Tunnel is ready: https://${domain} -> localhost:${port}`);
                return true;
            }
        }
    } catch (err) {
        console.warn('[FlowTunnel] Could not auto-start ngrok tunnel:', err.message);
    }
    return false;
}

