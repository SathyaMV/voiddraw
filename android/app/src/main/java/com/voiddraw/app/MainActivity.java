package com.voiddraw.app;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(VoidNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
