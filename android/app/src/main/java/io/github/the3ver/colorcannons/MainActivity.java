package io.github.the3ver.colorcannons;

import android.content.pm.ActivityInfo;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** Smallest screen width (dp) from which the device counts as a tablet and may rotate freely. */
    static final int TABLET_MIN_WIDTH_DP = 600;

    /** Phones stay portrait; tablets follow the user's rotation (also landscape). */
    static int orientationFor(int smallestScreenWidthDp) {
        return smallestScreenWidthDp < TABLET_MIN_WIDTH_DP
            ? ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            : ActivityInfo.SCREEN_ORIENTATION_FULL_USER;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before the bridge starts in super.onCreate.
        registerPlugin(GameVibratorPlugin.class);
        super.onCreate(savedInstanceState);
        setRequestedOrientation(orientationFor(getResources().getConfiguration().smallestScreenWidthDp));
    }
}
