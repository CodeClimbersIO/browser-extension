import browser from "webextension-polyfill";

// WebSocket connection to OS monitor
let websocket: WebSocket | null = null;
let reconnectAttempts = 0;
let currentPort: number | null = null;
const BASE_PORT = 8080;
const MAX_PORT = 8090;

// Track current active tab
let currentActiveTab: browser.Tabs.Tab | null = null;

/**
 * Clear all dynamic blocking rules.
 * This ensures the extension is stateless - os-monitor is the source of truth.
 */
async function clearAllBlockingRules() {
  try {
    const existingRules = await chrome.declarativeNetRequest.getDynamicRules();
    if (existingRules.length > 0) {
      const ruleIdsToRemove = existingRules.map(rule => rule.id);
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: ruleIdsToRemove
      });
      console.log(`🧹 Cleared ${ruleIdsToRemove.length} blocking rules`);
    }
  } catch (error) {
    console.error("❌ Failed to clear blocking rules:", error);
  }
}

// Message types for communication with OS monitor
interface UrlChangeMessage {
  type: "url_change";
  url: string;
  title: string;
  tabId: number;
  timestamp: number;
}

interface StatusMessage {
  type: "status_check";
}

interface ConnectionInitMessage {
  type: "connection_init";
}

interface RedirectTabMessage {
  type: "redirect_tab";
  tabId: number;
  redirectTo: string;
}

/**
 * Find available WebSocket port by trying ports sequentially
 */
async function findWebSocketPort(startPort = BASE_PORT, maxPort = MAX_PORT): Promise<number | null> {
  for (let port = startPort; port <= maxPort; port++) {
    try {
      const websocketUrl = `ws://localhost:${port}`;
      console.log(`🔍 Trying port ${port}...`);
      
      // Try to connect to this port
      const testSocket = new WebSocket(websocketUrl);
      
      const result = await new Promise<number | null>((resolve) => {
        const timeout = setTimeout(() => {
          testSocket.close();
          resolve(null); // This port didn't work
        }, 1000); // 1 second timeout per port
        
        testSocket.onopen = () => {
          clearTimeout(timeout);
          testSocket.close();
          console.log(`✅ Found Ebb OS Monitor on port ${port}`);
          resolve(port);
        };
        
        testSocket.onerror = () => {
          clearTimeout(timeout);
          testSocket.close();
          resolve(null); // This port didn't work
        };
        
        testSocket.onclose = () => {
          clearTimeout(timeout);
        };
      });
      
      if (result !== null) {
        return result; // Found a working port
      }
      
    } catch (error) {
      console.log(`❌ Port ${port} failed:`, error);
      continue;
    }
  }
  return null; // No ports worked
}

/**
 * Initialize WebSocket connection to OS monitor with port discovery
 */
async function connectToWebSocket() {
  if (websocket && websocket.readyState === WebSocket.OPEN) {
    return; // Already connected
  }

  try {
    console.log("🔗 Connecting to Ebb OS Monitor...");
    
    // Always try cached port first for faster reconnection
    let port = currentPort;
    if (port) {
      console.log(`🔍 Trying cached port ${port} first...`);
      try {
        const testSocket = new WebSocket(`ws://localhost:${port}`);
        const isPortStillWorking = await new Promise<boolean>((resolve) => {
          const timeout = setTimeout(() => {
            testSocket.close();
            resolve(false);
          }, 1000);
          
          testSocket.onopen = () => {
            clearTimeout(timeout);
            testSocket.close();
            resolve(true);
          };
          
          testSocket.onerror = () => {
            clearTimeout(timeout);
            testSocket.close();
            resolve(false);
          };
        });
        
        if (!isPortStillWorking) {
          console.log(`❌ Cached port ${port} no longer working, rediscovering...`);
          currentPort = null;
          port = null;
        }
      } catch (error) {
        console.log(`❌ Cached port ${port} failed, rediscovering...`);
        currentPort = null;
        port = null;
      }
    }
    
    // If no cached port or cached port failed, discover
    if (!port) {
      console.log("🔍 Discovering WebSocket port...");
      port = await findWebSocketPort();
      if (!port) {
        throw new Error("No Ebb OS Monitor found on any port");
      }
      currentPort = port; // Cache the discovered port
    }
    
    const websocketUrl = `ws://localhost:${port}`;
    console.log(`📡 Connecting to ${websocketUrl}`);
    websocket = new WebSocket(websocketUrl);

    websocket.onopen = () => {
      console.log("✅ Connected to Ebb OS Monitor WebSocket");
      reconnectAttempts = 0;
      
      // Send initial connection message
      sendToWebSocket({ type: "connection_init" });
      
      // Report current tab immediately
      reportCurrentTab();
    };

    websocket.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        handleWebSocketMessage(message);
      } catch (error) {
        console.error("Failed to parse WebSocket message:", error);
      }
    };

    websocket.onclose = async (event) => {
      console.log(`🔌 WebSocket connection closed: code=${event.code}, reason="${event.reason}"`);
      websocket = null;

      // Clear all blocking rules when disconnected - os-monitor is the source of truth
      await clearAllBlockingRules();

      // Don't reconnect immediately for normal closes
      if (event.code === 1000) {
        console.log("🛑 Normal close, not reconnecting automatically");
        return;
      }

      // Reset cached port on connection failure to try port discovery again
      if (event.code === 1006) {
        currentPort = null;
        console.log("🔄 Port cache cleared, will rediscover on next attempt");
      }

      // Attempt to reconnect with exponential backoff (retry indefinitely)
      const delay = Math.min(2000 * Math.pow(2, reconnectAttempts), 60000); // Start at 2s, max 60s
      reconnectAttempts++;
      console.log(`⏳ Reconnecting in ${delay}ms (attempt ${reconnectAttempts})`);
      setTimeout(() => connectToWebSocket(), delay);
    };

    websocket.onerror = (error) => {
      console.error("❌ WebSocket error:", error);
      // Clear cached port on error
      currentPort = null;
    };

  } catch (error) {
    console.error("Failed to create WebSocket connection:", error);
    // Retry connection after a delay
    setTimeout(connectToWebSocket, 5000);
  }
}

/**
 * Send message to WebSocket (OS monitor)
 */
function sendToWebSocket(message: any) {
  if (websocket && websocket.readyState === WebSocket.OPEN) {
    try {
      websocket.send(JSON.stringify(message));
    } catch (error) {
      console.error("Failed to send WebSocket message:", error);
    }
  } else {
    console.warn("WebSocket not connected, message dropped:", message.type);
    // Don't automatically reconnect on every send attempt to avoid spam
  }
}

/**
 * Handle messages from OS monitor WebSocket
 *
 * The extension is a pure interface - it only reports URLs and executes redirects.
 * Blocking decisions are made by os-monitor, not the extension.
 */
function handleWebSocketMessage(message: any) {
  console.log("📨 Received message from OS monitor:", message);

  switch (message.type) {
    case "connection_ack":
      console.log("🤝 Connection acknowledged:", message.message);
      break;
    case "status_response":
      console.log("📊 Status response:", message);
      break;
    case "redirect_tab":
      // Pure interface: os-monitor tells us exactly which tab to redirect
      handleRedirectTab(message as RedirectTabMessage);
      break;
    // Deprecated: block_url and update_rules created persistent rules
    // Now os-monitor uses redirect_tab for immediate, stateless redirects
    case "block_url":
    case "update_rules":
      console.log("⚠️ Deprecated message type (ignored):", message.type);
      break;
    default:
      console.log("❓ Unknown message type:", message.type);
  }
}

/**
 * Redirect a specific tab to a new URL
 */
async function handleRedirectTab(message: RedirectTabMessage) {
  console.log(`🔄 Received redirect request for tab ${message.tabId} -> ${message.redirectTo}`);
  
  try {
    await browser.tabs.update(message.tabId, { url: message.redirectTo });
    console.log(`✅ Successfully redirected tab ${message.tabId} to: ${message.redirectTo}`);
  } catch (error) {
    console.error(`❌ Failed to redirect tab ${message.tabId}:`, error);
  }
}

/**
 * Get current active tab and send URL to OS monitor
 */
async function reportCurrentTab() {
  try {
    const tabs = await browser.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    
    if (tab && tab.url && tab.id !== undefined) {
      // Only report if URL actually changed
      if (!currentActiveTab || 
          currentActiveTab.url !== tab.url || 
          currentActiveTab.id !== tab.id) {
        
        currentActiveTab = tab;
        
        const message: UrlChangeMessage = {
          type: "url_change",
          url: tab.url,
          title: tab.title || "",
          tabId: tab.id,
          timestamp: Date.now()
        };

        sendToWebSocket(message);
        console.log("📍 Reported tab change:", tab.url);
      }
    }
  } catch (error) {
    console.error("Failed to get current tab:", error);
  }
}

/**
 * Report connection status to the popup
 */
browser.runtime.onMessage.addListener((message: any) => {
  if (message?.type === "get_status") {
    return Promise.resolve({
      connected: websocket?.readyState === WebSocket.OPEN,
      port: currentPort,
    });
  }
  return undefined;
});

/**
 * Monitor active tab changes
 */
browser.tabs.onActivated.addListener(async () => {
  console.log("Active tab changed");
  await reportCurrentTab();
});

/**
 * Monitor window focus changes
 */
browser.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId !== browser.windows.WINDOW_ID_NONE) {
    console.log("Window focus changed");
    await reportCurrentTab();
  }
});

/**
 * Monitor tab updates (URL changes within same tab)
 */
browser.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // Use "loading" instead of "complete" to catch navigation BEFORE content loads
  // This enables immediate blocking without showing blocked content first
  if (changeInfo.status === "loading" && tab.active && tab.url) {
    console.log("Tab updated:", tab.url);
    await reportCurrentTab();
  }
});

/**
 * Initialize extension
 */
chrome.runtime.onStartup.addListener(async () => {
  console.log("🚀 Ebb extension starting up");
  // Clear any stale blocking rules - os-monitor is the source of truth
  await clearAllBlockingRules();
  connectToWebSocket();
});

chrome.runtime.onInstalled.addListener(async () => {
  console.log("📦 Ebb extension installed/updated");
  // Clear any stale blocking rules - os-monitor is the source of truth
  await clearAllBlockingRules();
  connectToWebSocket();
});

// Connect immediately when service worker starts
console.log("🔌 Ebb browser extension loaded");
// Clear any stale blocking rules on load - os-monitor is the source of truth
clearAllBlockingRules().then(() => {
  connectToWebSocket();
});

/**
 * Keep service worker alive
 */
const keepAlive = () => setInterval(chrome.runtime.getPlatformInfo, 20000);
chrome.runtime.onStartup.addListener(keepAlive);
keepAlive();
