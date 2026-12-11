package io.github.the3ver.colorcannons;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before the bridge starts in super.onCreate.
        registerPlugin(GameVibratorPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
