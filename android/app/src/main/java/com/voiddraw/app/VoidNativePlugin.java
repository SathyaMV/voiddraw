package com.voiddraw.app;

import android.app.Activity;

import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.GoogleAuthUtil;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;
import com.google.mlkit.common.MlKitException;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.common.model.RemoteModelManager;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognition;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognitionModel;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognitionModelIdentifier;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognizer;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognizerOptions;
import com.google.mlkit.vision.digitalink.recognition.Ink;
import com.google.mlkit.vision.digitalink.common.RecognitionCandidate;
import com.google.mlkit.vision.digitalink.recognition.RecognitionContext;
import com.google.mlkit.vision.digitalink.recognition.WritingArea;

import org.json.JSONArray;

import java.util.Arrays;
import java.util.List;

/**
 * Native helpers for VoidDraw:
 *  - authorize(): Google account + Drive (drive.file) access token via AuthorizationClient
 *  - clearToken(): drop a cached token on sign-out
 *  - recognizeInk(): on-device handwriting recognition with ML Kit Digital Ink
 */
@CapacitorPlugin(name = "VoidNative")
public class VoidNativePlugin extends Plugin {

    private static final List<Scope> SCOPES = Arrays.asList(
            new Scope("https://www.googleapis.com/auth/drive.file"),
            new Scope("email"));

    private ActivityResultLauncher<IntentSenderRequest> authLauncher;
    private PluginCall pendingAuthCall;

    @Override
    public void load() {
        authLauncher = getActivity().registerForActivityResult(
                new ActivityResultContracts.StartIntentSenderForResult(), this::onAuthResult);
    }

    // ---------------- Google sign-in ----------------

    @PluginMethod
    public void authorize(PluginCall call) {
        final boolean interactive = Boolean.TRUE.equals(call.getBoolean("interactive", false));
        AuthorizationRequest request = AuthorizationRequest.builder().setRequestedScopes(SCOPES).build();
        Identity.getAuthorizationClient(getActivity())
                .authorize(request)
                .addOnSuccessListener(result -> {
                    if (result.hasResolution()) {
                        if (!interactive || result.getPendingIntent() == null) {
                            call.resolve(new JSObject()); // no token: user must sign in
                            return;
                        }
                        pendingAuthCall = call;
                        try {
                            authLauncher.launch(new IntentSenderRequest.Builder(
                                    result.getPendingIntent().getIntentSender()).build());
                        } catch (Exception e) {
                            pendingAuthCall = null;
                            call.reject("Could not start Google sign-in: " + e.getMessage());
                        }
                    } else {
                        resolveToken(call, result);
                    }
                })
                .addOnFailureListener(e -> call.reject("Google sign-in failed: " + e.getMessage()));
    }

    private void onAuthResult(ActivityResult activityResult) {
        PluginCall call = pendingAuthCall;
        pendingAuthCall = null;
        if (call == null) return;
        if (activityResult.getResultCode() != Activity.RESULT_OK || activityResult.getData() == null) {
            call.reject("Sign-in cancelled");
            return;
        }
        try {
            AuthorizationResult result = Identity.getAuthorizationClient(getActivity())
                    .getAuthorizationResultFromIntent(activityResult.getData());
            resolveToken(call, result);
        } catch (Exception e) {
            call.reject("Google sign-in failed: " + e.getMessage());
        }
    }

    private void resolveToken(PluginCall call, AuthorizationResult result) {
        JSObject out = new JSObject();
        out.put("token", result.getAccessToken());
        call.resolve(out);
    }

    @PluginMethod
    public void clearToken(PluginCall call) {
        final String token = call.getString("token");
        if (token == null) { call.resolve(); return; }
        new Thread(() -> {
            try {
                GoogleAuthUtil.clearToken(getContext(), token);
            } catch (Exception ignored) { }
            call.resolve();
        }).start();
    }

    // ---------------- S Pen side button ----------------

    @PluginMethod
    public void setPenSideButtonEraser(PluginCall call) {
        MainActivity.penSideButtonErases = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        call.resolve();
    }

    // ---------------- Handwriting recognition ----------------

    @PluginMethod
    public void recognizeInk(PluginCall call) {
        String lang = call.getString("lang", "en-US");
        JSArray strokes = call.getArray("strokes");
        float width = call.getFloat("width", 0f);
        float height = call.getFloat("height", 0f);
        if (strokes == null || strokes.length() == 0) { call.reject("No strokes"); return; }

        DigitalInkRecognitionModelIdentifier modelId;
        try {
            modelId = DigitalInkRecognitionModelIdentifier.fromLanguageTag(lang);
        } catch (MlKitException e) {
            call.reject("Bad language tag: " + lang);
            return;
        }
        if (modelId == null) { call.reject("Handwriting language not supported: " + lang); return; }

        final Ink ink;
        try {
            Ink.Builder inkBuilder = Ink.builder();
            for (int i = 0; i < strokes.length(); i++) {
                JSONArray pts = strokes.getJSONArray(i);
                Ink.Stroke.Builder sb = Ink.Stroke.builder();
                for (int j = 0; j + 1 < pts.length(); j += 2) {
                    sb.addPoint(Ink.Point.create((float) pts.getDouble(j), (float) pts.getDouble(j + 1)));
                }
                inkBuilder.addStroke(sb.build());
            }
            ink = inkBuilder.build();
        } catch (Exception e) {
            call.reject("Bad stroke data: " + e.getMessage());
            return;
        }

        final DigitalInkRecognitionModel model = DigitalInkRecognitionModel.builder(modelId).build();
        final RemoteModelManager manager = RemoteModelManager.getInstance();
        manager.isModelDownloaded(model)
                .addOnSuccessListener(downloaded -> {
                    if (Boolean.TRUE.equals(downloaded)) {
                        recognize(call, model, ink, width, height);
                    } else {
                        notifyListeners("inkModelDownloading", new JSObject());
                        manager.download(model, new DownloadConditions.Builder().build())
                                .addOnSuccessListener(v -> recognize(call, model, ink, width, height))
                                .addOnFailureListener(e -> call.reject("Could not download handwriting model (needs internet once): " + e.getMessage()));
                    }
                })
                .addOnFailureListener(e -> call.reject("Model check failed: " + e.getMessage()));
    }

    private void recognize(PluginCall call, DigitalInkRecognitionModel model, Ink ink, float width, float height) {
        final DigitalInkRecognizer recognizer = DigitalInkRecognition.getClient(
                DigitalInkRecognizerOptions.builder(model).build());
        RecognitionContext.Builder ctx = RecognitionContext.builder().setPreContext("");
        if (width > 0 && height > 0) ctx.setWritingArea(new WritingArea(width, height));
        recognizer.recognize(ink, ctx.build())
                .addOnSuccessListener(result -> {
                    JSArray candidates = new JSArray();
                    for (RecognitionCandidate c : result.getCandidates()) candidates.put(c.getText());
                    JSObject out = new JSObject();
                    out.put("candidates", candidates);
                    call.resolve(out);
                    recognizer.close();
                })
                .addOnFailureListener(e -> {
                    call.reject("Recognition failed: " + e.getMessage());
                    recognizer.close();
                });
    }
}
