package app.web.olcai.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Locale;

/** Speech recognition, text to speech and saving files, which the Android WebView lacks. */
@CapacitorPlugin(name = "OlcNative", permissions = @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }))
public class OlcNativePlugin extends Plugin {

    private SpeechRecognizer recognizer;
    private TextToSpeech tts;

    private void emit(JSObject event) {
        getActivity().runOnUiThread(() ->
            getBridge().getWebView().evaluateJavascript("window.__olcNativeEvent && window.__olcNativeEvent(" + event + ")", null)
        );
    }

    private static JSObject event(String type) {
        return new JSObject().put("type", type);
    }

    // ---------- Speech to text ----------

    @PluginMethod
    public void startListening(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) listen(call);
        else requestPermissionForAlias("microphone", call, "microphoneResult");
    }

    @PermissionCallback
    private void microphoneResult(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) listen(call);
        else call.reject("microphone permission is off");
    }

    private void listen(PluginCall call) {
        if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
            call.reject("speech recognition is not available on this phone");
            return;
        }
        getActivity().runOnUiThread(() -> {
            destroyRecognizer();
            recognizer = SpeechRecognizer.createSpeechRecognizer(getContext());
            recognizer.setRecognitionListener(new Listener());
            recognizer.startListening(
                new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, call.getString("lang", "en-US"))
                    .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            );
            call.resolve();
        });
    }

    @PluginMethod
    public void stopListening(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (recognizer != null) recognizer.stopListening();
            call.resolve();
        });
    }

    private void destroyRecognizer() {
        if (recognizer != null) recognizer.destroy();
        recognizer = null;
    }

    private class Listener implements RecognitionListener {

        private void result(Bundle bundle, boolean isFinal) {
            ArrayList<String> texts = bundle.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            String text = texts == null || texts.isEmpty() ? "" : texts.get(0);
            if (isFinal || !text.isEmpty()) emit(event("sttResult").put("text", text).put("final", isFinal));
        }

        @Override
        public void onResults(Bundle results) {
            result(results, true);
        }

        @Override
        public void onPartialResults(Bundle partial) {
            result(partial, false);
        }

        @Override
        public void onError(int error) {
            if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) emit(event("sttEnd"));
            else if (error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT) emit(event("sttError").put("error", "no internet connection"));
            else emit(event("sttError").put("error", "code " + error));
        }

        @Override
        public void onReadyForSpeech(Bundle params) {}

        @Override
        public void onBeginningOfSpeech() {}

        @Override
        public void onRmsChanged(float rmsdB) {}

        @Override
        public void onBufferReceived(byte[] buffer) {}

        @Override
        public void onEndOfSpeech() {}

        @Override
        public void onEvent(int eventType, Bundle params) {}
    }

    // ---------- Text to speech ----------

    @PluginMethod
    public void speak(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (tts != null) {
                speakNow(call);
                return;
            }
            tts = new TextToSpeech(getContext(), (status) -> {
                if (status == TextToSpeech.SUCCESS) {
                    getActivity().runOnUiThread(() -> speakNow(call));
                } else {
                    tts = null;
                    call.reject("text to speech is not available");
                }
            });
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override
                public void onStart(String id) {
                    emit(event("ttsStart").put("id", id));
                }

                @Override
                public void onDone(String id) {
                    emit(event("ttsEnd").put("id", id));
                }

                @Override
                public void onError(String id) {
                    emit(event("ttsEnd").put("id", id));
                }
            });
        });
    }

    private void speakNow(PluginCall call) {
        if (tts == null) {
            call.reject("text to speech is not available");
            return;
        }
        tts.setLanguage(Locale.forLanguageTag(call.getString("lang", "en-US")));
        tts.setPitch(call.getFloat("pitch", 1f));
        tts.setSpeechRate(call.getFloat("rate", 1f));
        String text = call.getString("text", "");
        int max = TextToSpeech.getMaxSpeechInputLength() - 1;
        int result = tts.speak(text.length() > max ? text.substring(0, max) : text, TextToSpeech.QUEUE_FLUSH, null, call.getString("id", "0"));
        if (result == TextToSpeech.SUCCESS) {
            call.resolve();
            return;
        }
        // Android can stop the speech service in the background; reconnect once, then give up.
        tts.shutdown();
        tts = null;
        if (call.getData().optBoolean("retried")) {
            call.reject("text to speech failed");
            return;
        }
        call.getData().put("retried", true);
        speak(call);
    }

    @PluginMethod
    public void stopSpeaking(PluginCall call) {
        if (tts != null) tts.stop();
        call.resolve();
    }

    // ---------- Files ----------

    @PluginMethod
    public void saveFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("mime", "application/octet-stream"))
            .putExtra(Intent.EXTRA_TITLE, call.getString("name", "olc-file"));
        startActivityForResult(call, intent, "saveFileResult");
    }

    @ActivityCallback
    private void saveFileResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        if (uri == null) {
            call.reject("cancelled");
            return;
        }
        try (OutputStream out = getContext().getContentResolver().openOutputStream(uri)) {
            out.write(Base64.decode(call.getString("base64", ""), Base64.DEFAULT));
            call.resolve();
        } catch (Exception e) {
            call.reject("could not save the file", e);
        }
    }

    @Override
    protected void handleOnPause() {
        if (tts != null) tts.stop();
    }

    @Override
    protected void handleOnDestroy() {
        destroyRecognizer();
        if (tts != null) tts.shutdown();
    }
}
