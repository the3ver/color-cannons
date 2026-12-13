package io.github.the3ver.colorcannons;

import static org.junit.Assert.assertEquals;

import android.content.pm.ActivityInfo;
import org.junit.Test;

public class OrientationTest {

    @Test
    public void phonesStayPortrait() {
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT, MainActivity.orientationFor(360));
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT, MainActivity.orientationFor(599));
    }

    @Test
    public void tabletsRotateFreely() {
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_FULL_USER, MainActivity.orientationFor(600));
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_FULL_USER, MainActivity.orientationFor(800));
    }
}
