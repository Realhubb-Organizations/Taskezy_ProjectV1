package com.realcrm.taskezy.app;

import android.os.Bundle;
import android.webkit.CookieManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CallLogPlugin.class);
        super.onCreate(savedInstanceState);
    }

    // Android often kills the app during a phone call. The WebView only
    // writes cookies to disk every so often, so a refresh-token cookie
    // rotated just before that was lost and the app came back with the old
    // one (logged out with "Authentication required"). Save them as soon
    // as the app leaves the screen.
    @Override
    public void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }
}
