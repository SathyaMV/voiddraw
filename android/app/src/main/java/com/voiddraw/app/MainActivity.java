package com.voiddraw.app;

import android.os.Bundle;
import android.view.MotionEvent;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** Toggled from the app's "Pen side button erases" setting (VoidNative.setPenSideButtonEraser). */
    static volatile boolean penSideButtonErases = true;

    // Samsung S Pen: on some devices a touch made while the side button is
    // held arrives with these Samsung-specific action codes instead of the
    // standard DOWN / UP / MOVE / CANCEL, which the web view ignores.
    private static final int SPEN_ACTION_DOWN = 211;
    private static final int SPEN_ACTION_UP = 212;
    private static final int SPEN_ACTION_MOVE = 213;
    private static final int SPEN_ACTION_CANCEL = 214;

    private static final int STYLUS_BUTTONS = MotionEvent.BUTTON_STYLUS_PRIMARY
            | MotionEvent.BUTTON_STYLUS_SECONDARY | MotionEvent.BUTTON_SECONDARY;

    private boolean eraserStroke = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(VoidNativePlugin.class);
        super.onCreate(savedInstanceState);
    }

    /**
     * S Pen side button -> eraser, like Samsung Notes: a stroke that starts
     * while the side button is held is passed on to the canvas as an
     * eraser-tip stroke (TOOL_TYPE_ERASER). The canvas erases everything the
     * stroke touches, then goes back to the current tool when the pen lifts.
     */
    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        MotionEvent converted = toEraserIfPenButton(ev);
        if (converted == null) return super.dispatchTouchEvent(ev);
        try {
            return super.dispatchTouchEvent(converted);
        } finally {
            converted.recycle();
        }
    }

    private static int standardAction(int masked) {
        switch (masked) {
            case SPEN_ACTION_DOWN: return MotionEvent.ACTION_DOWN;
            case SPEN_ACTION_UP: return MotionEvent.ACTION_UP;
            case SPEN_ACTION_MOVE: return MotionEvent.ACTION_MOVE;
            case SPEN_ACTION_CANCEL: return MotionEvent.ACTION_CANCEL;
            default: return masked;
        }
    }

    /** Returns a converted copy, or null to pass the event through unchanged. */
    private MotionEvent toEraserIfPenButton(MotionEvent ev) {
        final int rawMasked = ev.getActionMasked();
        final boolean samsungButtonAction = rawMasked >= SPEN_ACTION_DOWN && rawMasked <= SPEN_ACTION_CANCEL;
        final int masked = standardAction(rawMasked);
        final int n = ev.getPointerCount();

        boolean stylus = false;
        for (int i = 0; i < n; i++) {
            if (ev.getToolType(i) == MotionEvent.TOOL_TYPE_STYLUS) { stylus = true; break; }
        }

        if (masked == MotionEvent.ACTION_DOWN) {
            eraserStroke = penSideButtonErases && stylus
                    && (samsungButtonAction || (ev.getButtonState() & STYLUS_BUTTONS) != 0);
        }
        if (!eraserStroke && !samsungButtonAction) return null;

        final int action = (masked == rawMasked)
                ? ev.getAction()
                : (masked | (ev.getActionIndex() << MotionEvent.ACTION_POINTER_INDEX_SHIFT));

        MotionEvent.PointerProperties[] props = new MotionEvent.PointerProperties[n];
        for (int i = 0; i < n; i++) {
            props[i] = new MotionEvent.PointerProperties();
            ev.getPointerProperties(i, props[i]);
            if (eraserStroke && props[i].toolType == MotionEvent.TOOL_TYPE_STYLUS) {
                props[i].toolType = MotionEvent.TOOL_TYPE_ERASER;
            }
        }
        final int buttons = eraserStroke ? (ev.getButtonState() & ~STYLUS_BUTTONS) : ev.getButtonState();

        // Keep the batched (historical) samples so the erase path stays smooth.
        final int history = ev.getHistorySize();
        MotionEvent out = MotionEvent.obtain(
                ev.getDownTime(),
                history > 0 ? ev.getHistoricalEventTime(0) : ev.getEventTime(),
                action, n, props, coords(ev, n, history > 0 ? 0 : -1),
                ev.getMetaState(), buttons, ev.getXPrecision(), ev.getYPrecision(),
                ev.getDeviceId(), ev.getEdgeFlags(), ev.getSource(), ev.getFlags());
        for (int h = 1; h < history; h++) {
            out.addBatch(ev.getHistoricalEventTime(h), coords(ev, n, h), ev.getMetaState());
        }
        if (history > 0) out.addBatch(ev.getEventTime(), coords(ev, n, -1), ev.getMetaState());

        if (masked == MotionEvent.ACTION_UP || masked == MotionEvent.ACTION_CANCEL) eraserStroke = false;
        return out;
    }

    /** Pointer coordinates of the current sample (pos = -1) or a historical one. */
    private static MotionEvent.PointerCoords[] coords(MotionEvent ev, int n, int pos) {
        MotionEvent.PointerCoords[] c = new MotionEvent.PointerCoords[n];
        for (int i = 0; i < n; i++) {
            c[i] = new MotionEvent.PointerCoords();
            if (pos < 0) ev.getPointerCoords(i, c[i]);
            else ev.getHistoricalPointerCoords(i, pos, c[i]);
        }
        return c;
    }
}
