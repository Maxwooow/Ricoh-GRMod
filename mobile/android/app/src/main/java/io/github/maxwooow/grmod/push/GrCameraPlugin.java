package io.github.maxwooow.grmod.push;

import android.Manifest;
import android.app.Activity;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.util.Base64;
import android.view.HapticFeedbackConstants;
import android.view.WindowManager;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * The page's way to the camera: Bluetooth scan, the firmware file, and a {@link PushSession}.
 *
 * Events: "found" (a camera seen while scanning), "stage", "progress", "log", "finished".
 */
@SuppressLint("MissingPermission")
@CapacitorPlugin(
        name = "GrCamera",
        permissions = {
                @Permission(alias = "bluetooth", strings = {Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT}),
                @Permission(alias = "location", strings = {Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION}),
                @Permission(alias = "nearby", strings = {Manifest.permission.NEARBY_WIFI_DEVICES})
        })
public class GrCameraPlugin extends Plugin {
    static final UUID ADV_INFO = UUID.fromString("9a5ed1c5-74cc-4c50-b5b6-66a48e7ccff1");
    static final UUID ADV_PAIRING = UUID.fromString("0f291746-0c80-4726-87a7-3c501fd3b4b6");

    private volatile File firmware;
    private volatile PushSession session;
    private ScanCallback scanCallback;

    // ------------------------------------------------------------------ permissions

    private String[] neededAliases() {
        List<String> a = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 31) a.add("bluetooth");
        if (Build.VERSION.SDK_INT <= 32) a.add("location");      // BLE scan before 12, Wi-Fi requests before 13
        if (Build.VERSION.SDK_INT >= 33) a.add("nearby");
        return a.toArray(new String[0]);
    }

    private boolean granted() {
        for (String a : neededAliases()) if (getPermissionState(a) != PermissionState.GRANTED) return false;
        return true;
    }

    @PluginMethod
    public void ensurePermissions(PluginCall call) {
        if (granted()) { call.resolve(status()); return; }
        requestPermissionForAliases(neededAliases(), call, "permissionsDone");
    }

    @PermissionCallback
    private void permissionsDone(PluginCall call) {
        if (granted()) call.resolve(status());
        else call.reject(L.s("未获得 Bluetooth® / 附近设备权限。", "Bluetooth / nearby devices permission was not given"), "permission");
    }

    private JSObject status() {
        JSObject o = new JSObject();
        BluetoothAdapter ad = adapter();
        o.put("bluetooth", ad != null && ad.isEnabled());
        o.put("permissions", granted());
        o.put("sdk", Build.VERSION.SDK_INT);
        o.put("vpn", CameraNet.vpnActive(getContext()));
        return o;
    }

    @PluginMethod
    public void getStatus(PluginCall call) { call.resolve(status()); }

    /** The page's language ("zh", "en"): the language of the push messages and the log. */
    @PluginMethod
    public void setLanguage(PluginCall call) { L.set(call.getString("lang", "en")); call.resolve(); }

    private BluetoothAdapter adapter() {
        BluetoothManager m = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        return m == null ? null : m.getAdapter();
    }

    // ------------------------------------------------------------------ scan

    private static boolean looksLikeCamera(String name, ScanRecord rec) {
        if (name != null && (name.startsWith("GR_") || name.toUpperCase(Locale.ROOT).contains("RICOH"))) return true;
        if (rec != null && rec.getServiceUuids() != null) {
            for (ParcelUuid u : rec.getServiceUuids()) {
                if (ADV_INFO.equals(u.getUuid()) || ADV_PAIRING.equals(u.getUuid())) return true;
            }
        }
        return false;
    }

    private static JSObject deviceJson(BluetoothDevice d, String name, int rssi) {
        JSObject o = new JSObject();
        o.put("address", d.getAddress());
        o.put("name", name != null ? name : d.getName());
        o.put("rssi", rssi);
        o.put("bonded", d.getBondState() == BluetoothDevice.BOND_BONDED);
        return o;
    }

    /** Cameras the phone is paired with (they may not advertise while another app is connected). */
    @PluginMethod
    public void bondedCameras(PluginCall call) {
        if (!granted()) { call.reject(L.s("请先授权。", "Allow the permissions first"), "permission"); return; }
        BluetoothAdapter ad = adapter();
        JSArray list = new JSArray();
        if (ad != null) {
            for (BluetoothDevice d : ad.getBondedDevices()) {
                if (looksLikeCamera(d.getName(), null)) list.put(deviceJson(d, d.getName(), 0));
            }
        }
        JSObject r = new JSObject();
        r.put("devices", list);
        call.resolve(r);
    }

    @PluginMethod
    public void scan(final PluginCall call) {
        if (!granted()) { call.reject(L.s("请先授权。", "Allow the permissions first"), "permission"); return; }
        BluetoothAdapter ad = adapter();
        if (ad == null || !ad.isEnabled()) { call.reject(L.s("Bluetooth® 未开启", "Bluetooth is off"), "bluetooth-off"); return; }
        final BluetoothLeScanner sc = ad.getBluetoothLeScanner();
        if (sc == null) { call.reject(L.s("Bluetooth® 未开启", "Bluetooth is off"), "bluetooth-off"); return; }
        stopScan();
        final Map<String, JSObject> found = new LinkedHashMap<>();
        scanCallback = new ScanCallback() {
            @Override public void onScanResult(int type, ScanResult r) {
                ScanRecord rec = r.getScanRecord();
                String name = rec != null && rec.getDeviceName() != null ? rec.getDeviceName() : r.getDevice().getName();
                if (!looksLikeCamera(name, rec)) return;
                JSObject o = deviceJson(r.getDevice(), name, r.getRssi());
                boolean fresh = !found.containsKey(r.getDevice().getAddress());
                found.put(r.getDevice().getAddress(), o);
                if (fresh) notifyListeners("found", o);
            }
            @Override public void onScanFailed(int code) {
                notifyListeners("log", line(L.s("Bluetooth® 扫描失败，code=", "Bluetooth scan failed, code=") + code, true));
            }
        };
        ScanSettings s = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
        sc.startScan(null, s, scanCallback);
        long ms = call.getLong("ms", 8000L);
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            stopScan();
            JSArray list = new JSArray();
            for (JSObject o : found.values()) list.put(o);
            JSObject r = new JSObject();
            r.put("devices", list);
            call.resolve(r);
        }, ms);
    }

    private void stopScan() {
        ScanCallback cb = scanCallback;
        scanCallback = null;
        if (cb == null) return;
        BluetoothAdapter ad = adapter();
        if (ad != null && ad.getBluetoothLeScanner() != null) {
            try { ad.getBluetoothLeScanner().stopScan(cb); } catch (Exception ignored) { }
        }
    }

    // ------------------------------------------------------------------ files from the page (sent in base64 chunks)

    private File dir(String name) {
        File d = new File(getContext().getFilesDir(), name);
        if (!d.isDirectory()) d.mkdirs();
        return d;
    }

    private static final java.util.regex.Pattern KEY = java.util.regex.Pattern.compile("^[A-Za-z0-9._-]{1,128}$");

    private static final class Upload { File file; FileOutputStream out; }
    private final Map<String, Upload> uploads = new java.util.concurrent.ConcurrentHashMap<>();
    private final java.util.concurrent.atomic.AtomicInteger uploadSeq = new java.util.concurrent.atomic.AtomicInteger();

    @PluginMethod
    public void uploadBegin(PluginCall call) {
        try {
            Upload u = new Upload();
            String id = "u" + uploadSeq.incrementAndGet();
            u.file = new File(dir("incoming"), id + ".part");
            u.out = new FileOutputStream(u.file);
            uploads.put(id, u);
            JSObject r = new JSObject();
            r.put("id", id);
            call.resolve(r);
        } catch (IOException e) { call.reject(e.getMessage()); }
    }

    @PluginMethod
    public void uploadAppend(PluginCall call) {
        Upload u = uploads.get(call.getString("id", ""));
        if (u == null) { call.reject("no such upload"); return; }
        try {
            u.out.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            call.resolve();
        } catch (IOException | IllegalArgumentException e) { call.reject(e.getMessage()); }
    }

    /** The file waiting for the save dialog's answer. */
    private volatile File exportFile;

    @ActivityCallback
    private void exportResult(PluginCall call, ActivityResult result) {
        File f = exportFile;
        exportFile = null;
        if (call == null) { if (f != null) f.delete(); return; }
        Uri to = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        if (to == null || f == null) {
            if (f != null) f.delete();
            JSObject r = new JSObject();
            r.put("cancelled", true);
            call.resolve(r);
            return;
        }
        new Thread(() -> {
            try {
                JSObject r = new JSObject();
                r.put("path", Downloads.copy(getContext(), f, to));
                call.resolve(r);
            } catch (IOException e) {
                call.reject(e.getMessage());
            } finally {
                f.delete();
            }
        }, "export").start();
    }

    /** Ends an upload and puts the file where `to` says: "store" (key), "push" (the file to push next), "download" (where the user saves it). */
    @PluginMethod
    public void uploadEnd(PluginCall call) {
        Upload u = uploads.remove(call.getString("id", ""));
        if (u == null) { call.reject("no such upload"); return; }
        String to = call.getString("to", "");
        try {
            u.out.close();
            JSObject r = new JSObject();
            switch (to) {
                case "store": {
                    String key = call.getString("key", "");
                    if (!KEY.matcher(key).matches()) throw new IOException("bad key");
                    move(u.file, new File(dir("store"), key));
                    break;
                }
                case "push": {
                    if (session != null) throw new IOException(L.s("已有推送正在进行，无法替换固件", "A push is already running"));
                    File target = new File(dir("firmware"), "push.bin");
                    move(u.file, target);
                    firmware = target;
                    r = infoJson(FirmwareInfo.read(target));
                    break;
                }
                case "download": {
                    // the system's save dialog; the answer comes to exportResult
                    String name = Downloads.safeName(call.getString("name", "fwdc248b.bin"));
                    File keep = new File(dir("export"), name);
                    File[] old = keep.getParentFile().listFiles();
                    if (old != null) for (File f : old) f.delete();
                    move(u.file, keep);
                    exportFile = keep;
                    getActivity().runOnUiThread(() -> startActivityForResult(call, Downloads.saveAs(name), "exportResult"));
                    return;
                }
                case "jpeg": {
                    // A picture the WebView cannot decode (HEIC / HEIF from a phone camera): decoded here, in sRGB,
                    // turned upright, and handed back as a JPEG the page can read.
                    File outDir = dir("pictures");
                    File[] old = outDir.listFiles();
                    if (old != null) for (File f : old) f.delete();
                    File target = new File(outDir, "picture-" + System.currentTimeMillis() + ".jpg");
                    toJpeg(u.file, target);
                    u.file.delete();
                    r.put("path", target.getAbsolutePath());
                    break;
                }
                default: throw new IOException("bad target");
            }
            call.resolve(r);
        } catch (IOException e) {
            u.file.delete();
            call.reject(e.getMessage());
        }
    }

    /** Decodes any picture Android can (HEIC / HEIF included) into an sRGB JPEG, at most 4096 px on the long side. */
    private static void toJpeg(File in, File out) throws IOException {
        android.graphics.Bitmap bmp;
        try {
            bmp = android.graphics.ImageDecoder.decodeBitmap(android.graphics.ImageDecoder.createSource(in), (decoder, info, src) -> {
                decoder.setAllocator(android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE);
                decoder.setTargetColorSpace(android.graphics.ColorSpace.get(android.graphics.ColorSpace.Named.SRGB));
                int w = info.getSize().getWidth(), h = info.getSize().getHeight(), longSide = Math.max(w, h);
                if (longSide > 4096) decoder.setTargetSize(Math.max(1, w * 4096 / longSide), Math.max(1, h * 4096 / longSide));
            });
        } catch (Exception e) {
            throw new IOException("cannot decode the picture: " + e.getMessage());
        }
        try (FileOutputStream os = new FileOutputStream(out)) {
            if (!bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 95, os)) throw new IOException("cannot write JPEG");
        } finally {
            bmp.recycle();
        }
    }

    private static void move(File from, File to) throws IOException {
        if (to.exists() && !to.delete()) throw new IOException("cannot replace " + to.getName());
        if (!from.renameTo(to)) throw new IOException("cannot move " + from.getName());
    }

    /** A stored value: its path (the page reads it through the WebView's file server), or exists = false. */
    @PluginMethod
    public void storeRead(PluginCall call) {
        String key = call.getString("key", "");
        if (!KEY.matcher(key).matches()) { call.reject("bad key"); return; }
        File f = new File(dir("store"), key);
        JSObject r = new JSObject();
        r.put("exists", f.isFile());
        if (f.isFile()) { r.put("path", f.getAbsolutePath()); r.put("size", f.length()); }
        call.resolve(r);
    }

    @PluginMethod
    public void storeDelete(PluginCall call) {
        String key = call.getString("key", "");
        if (!KEY.matcher(key).matches()) { call.reject("bad key"); return; }
        new File(dir("store"), key).delete();
        call.resolve();
    }

    // ------------------------------------------------------------------ the official firmware from Ricoh's site

    private final Ricoh ricoh = new Ricoh(null);
    private volatile boolean downloading;

    @PluginMethod
    public void firmwareLatest(final PluginCall call) {
        final String model = call.getString("model", "");
        new Thread(() -> {
            try { call.resolve(JSObject.fromJSONObject(ricoh.latestJson(model))); }
            catch (Ricoh.NoRelease e) { call.reject(e.getMessage(), "not-found"); }
            catch (Exception e) { call.reject(String.valueOf(e.getMessage()), "network"); }
        }, "ricoh-latest").start();
    }

    /** Downloads and unpacks; resolves with the firmware file's path (read by the page through the file server). */
    @PluginMethod
    public void firmwareDownload(final PluginCall call) {
        if (downloading) { call.reject("a download is already running", "busy"); return; }
        downloading = true;
        final String model = call.getString("model", ""), version = call.getString("version", "");
        new Thread(() -> {
            File work = new File(getContext().getCacheDir(), "firmware.zip");
            File out = new File(getContext().getCacheDir(), "firmware.bin");
            try {
                Ricoh.Release rel = ricoh.chosen(model, version);
                final long[] last = {0};
                String name = ricoh.download(rel, work, out, (received, total) -> {
                    long now = System.currentTimeMillis();
                    if (now - last[0] < 150) return;
                    last[0] = now;
                    JSObject o = new JSObject();
                    o.put("received", received);
                    o.put("total", total);
                    notifyListeners("firmwareProgress", o);
                });
                JSObject r = new JSObject();
                r.put("name", name);
                r.put("version", rel.version);
                r.put("path", out.getAbsolutePath());
                call.resolve(r);
            } catch (Ricoh.NoRelease e) { call.reject(e.getMessage(), "not-found"); }
            catch (Ricoh.Checksum e) { call.reject(e.getMessage(), "checksum"); }
            catch (Exception e) { call.reject(String.valueOf(e.getMessage()), String.valueOf(e.getMessage()).contains("cancelled") ? "cancelled" : "network"); }
            finally { work.delete(); downloading = false; }
        }, "ricoh-download").start();
    }

    @PluginMethod
    public void firmwareCancel(PluginCall call) { ricoh.cancel(); call.resolve(); }

    /** The model's download page, for the licence terms. */
    @PluginMethod
    public void firmwarePage(final PluginCall call) {
        final String model = call.getString("model", ""), version = call.getString("version", "");
        new Thread(() -> {
            try { open(ricoh.chosen(model, version).page); call.resolve(); }
            catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
        }, "ricoh-page").start();
    }

    private void open(String url) {
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) return;
        Intent i = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
    }

    @PluginMethod
    public void openUrl(PluginCall call) {
        try { open(call.getString("url")); call.resolve(); } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
    }

    // ------------------------------------------------------------------ GR Mod's own updates (Updater)

    private Updater updater;
    private Updater updater() { if (updater == null) updater = new Updater(getContext()); return updater; }

    /** A small text file from GitHub (update-android.json, its signature): the page checks the signature. */
    @PluginMethod
    public void updateFetch(final PluginCall call) {
        final String url = call.getString("url", "");
        new Thread(() -> {
            try { JSObject o = new JSObject(); o.put("text", updater().fetchText(url)); call.resolve(o); }
            catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
        }, "update-fetch").start();
    }

    /** The APK of a signed manifest, kept only with that size and SHA-256. Events: "updateProgress". */
    @PluginMethod
    public void updateDownload(final PluginCall call) {
        final String url = call.getString("url", "");
        final long size = call.getData().optLong("size", 0);
        final String sha = call.getString("sha256", "");
        new Thread(() -> {
            try {
                updater().download(url, size, sha, (got, total) -> {
                    JSObject o = new JSObject();
                    o.put("received", got);
                    o.put("total", total);
                    notifyListeners("updateProgress", o);
                });
                call.resolve();
            } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
        }, "update-download").start();
    }

    @PluginMethod
    public void updateCancel(PluginCall call) { updater().cancel(); call.resolve(); }

    /** {ok}: may GR Mod install apps; with open: true, the system page where the user allows it is opened. */
    @PluginMethod
    public void updateCanInstall(PluginCall call) {
        boolean ok = updater().canInstall();
        if (!ok && call.getBoolean("open", false)) {
            try { getContext().startActivity(updater().permissionIntent()); } catch (Exception ignored) { /* no such page */ }
        }
        JSObject o = new JSObject();
        o.put("ok", ok);
        call.resolve(o);
    }

    /** Hands the downloaded APK to the system's installer. Events: "updateStatus" {status, message}. */
    @PluginMethod
    public void updateInstall(final PluginCall call) {
        new Thread(() -> {
            try {
                updater().install(updater().apkFile(), (status, message) -> {
                    JSObject o = new JSObject();
                    o.put("status", status);
                    o.put("message", message);
                    notifyListeners("updateStatus", o);
                });
                call.resolve();
            } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
        }, "update-install").start();
    }

    /** The system back button: the page decides (see ui/src/host-android.ts). False when no page is listening. */
    public boolean back() {
        if (!hasListeners("back")) return false;
        notifyListeners("back", new JSObject());
        return true;
    }

    /** Leaves the app as Home does (it stays as it is, in the background). */
    @PluginMethod
    public void leave(PluginCall call) {
        getActivity().runOnUiThread(() -> getActivity().moveTaskToBack(true));
        call.resolve();
    }

    /** A light tap of the vibration motor, as the system's own controls give (no permission needed). */
    @PluginMethod
    public void haptic(PluginCall call) {
        int kind = "confirm".equals(call.getString("kind")) && Build.VERSION.SDK_INT >= 30
            ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.CLOCK_TICK;
        getActivity().runOnUiThread(() -> {
            bridge.getWebView().performHapticFeedback(kind);
            call.resolve();
        });
    }

    @PluginMethod
    public void appInfo(PluginCall call) {
        JSObject r = new JSObject();
        try {
            android.content.pm.PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            r.put("version", pi.versionName);
        } catch (Exception e) { r.put("version", ""); }
        r.put("sdk", Build.VERSION.SDK_INT);
        r.put("device", Build.MANUFACTURER + " " + Build.MODEL);
        call.resolve(r);
    }

    static JSObject infoJson(FirmwareInfo i) {
        JSObject o = new JSObject();
        o.put("size", i.size);
        o.put("sha256", i.sha256);
        o.put("container", i.container);
        o.put("error", i.error);
        o.put("official", i.official);
        o.put("version", i.version);
        o.put("date", i.date);
        o.put("describe", i.describe());
        JSArray m = new JSArray();
        for (FirmwareInfo.Model x : i.models) {
            JSObject r = new JSObject();
            r.put("name", x.name);
            r.put("version", x.version);
            m.put(r);
        }
        o.put("models", m);
        return o;
    }

    // ------------------------------------------------------------------ the session

    private JSObject line(String text, boolean detail) {
        JSObject o = new JSObject();
        o.put("text", text);
        o.put("detail", detail);
        return o;
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (!granted()) { call.reject(L.s("请先授权。", "Allow the permissions first"), "permission"); return; }
        if (session != null) { call.reject(L.s("已有推送正在进行", "A push is already running"), "busy"); return; }
        String address = call.getString("address");
        String modeName = call.getString("mode", "INFO");
        PushSession.Mode mode;
        try { mode = PushSession.Mode.valueOf(modeName.toUpperCase(Locale.ROOT).replace('-', '_')); }
        catch (IllegalArgumentException e) { call.reject("mode?"); return; }
        if (mode != PushSession.Mode.INFO && firmware == null) { call.reject(L.s("尚未选择固件文件", "No firmware file chosen yet"), "no-file"); return; }
        BluetoothAdapter ad = adapter();
        if (ad == null || !ad.isEnabled()) { call.reject(L.s("Bluetooth® 未开启", "Bluetooth is off"), "bluetooth-off"); return; }
        if (address == null || !BluetoothAdapter.checkBluetoothAddress(address)) { call.reject(L.s("照相机地址不正确", "Not a camera address"), "address"); return; }
        stopScan();
        BluetoothDevice dev = ad.getRemoteDevice(address);
        PushLog log = new PushLog(dir("logs"), (text, detail) -> notifyListeners("log", line(text, detail)));
        log.add(L.s("GR Mod Android，模式 ", "GR Mod Android, mode ") + mode + L.s("，照相机 ", ", camera ") + address + ", Android " + Build.VERSION.RELEASE + " (" + Build.MODEL + ")");
        keepScreenOn(true);
        session = new PushSession(getContext(), dev, firmware, mode, log, new PushSession.Events() {
            @Override public void stage(String id, String text) {
                JSObject o = new JSObject();
                o.put("id", id);
                o.put("text", text);
                notifyListeners("stage", o);
            }
            @Override public void progress(long sent, long total) {
                JSObject o = new JSObject();
                o.put("sent", sent);
                o.put("total", total);
                notifyListeners("progress", o);
            }
            @Override public void finished(JSONObject result) {
                session = null;
                keepScreenOn(false);
                try { notifyListeners("finished", JSObject.fromJSONObject(result)); }
                catch (org.json.JSONException e) { notifyListeners("finished", new JSObject()); }
            }
        });
        session.start();
        call.resolve();
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        PushSession s = session;
        if (s != null) s.cancel();
        call.resolve();
    }

    private void keepScreenOn(boolean on) {
        if (getActivity() == null) return;
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    /** Opens Android's share sheet with a log as text (to send it by mail, chat, Drive…). */
    @PluginMethod
    public void shareLog(PluginCall call) {
        String path = call.getString("path");
        try {
            File f = new File(path == null ? "" : path);
            File logs = dir("logs");
            String logsPrefix = logs.getCanonicalPath() + File.separator;
            if (!f.getCanonicalPath().startsWith(logsPrefix)) { call.reject("not a log"); return; }
            String text = new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_SUBJECT, L.s("GR Mod 推送日志 ", "GR Mod push log ") + f.getName());
            i.putExtra(Intent.EXTRA_TEXT, text);
            getActivity().startActivity(Intent.createChooser(i, L.s("发送日志", "Send the log")));
            call.resolve();
        } catch (IOException e) { call.reject(e.getMessage()); }
    }

    @Override
    protected void handleOnDestroy() {
        stopScan();
        PushSession s = session;
        if (s != null) s.cancel();
        for (Upload u : uploads.values()) {
            try { u.out.close(); } catch (IOException ignored) { }
            //noinspection ResultOfMethodCallIgnored
            u.file.delete();
        }
        uploads.clear();
    }
}
