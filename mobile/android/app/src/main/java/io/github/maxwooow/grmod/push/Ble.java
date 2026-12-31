package io.github.maxwooow.grmod.push;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothProfile;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;

import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * One GATT connection to the camera, used from a single worker thread: every call blocks until the
 * camera answered (Android runs one GATT operation at a time).
 */
@SuppressLint("MissingPermission") // the plugin asks for BLUETOOTH_CONNECT / location before a session starts
public final class Ble {
    public interface Listener {
        void onNotify(UUID uuid, byte[] value);
        void onDisconnected(int status);
    }

    public static final class BleException extends Exception {
        public final boolean uncertain;
        public BleException(String m) { this(m, false); }
        public BleException(String m, boolean uncertain) { super(m); this.uncertain = uncertain; }
    }

    private enum OpKind { READ, WRITE, DESCRIPTOR }

    private static final class PendingOp {
        final BluetoothGatt gatt;
        final OpKind kind;
        final UUID uuid;
        final CountDownLatch latch = new CountDownLatch(1);
        volatile int status = -1;
        volatile byte[] value;
        PendingOp(BluetoothGatt gatt, OpKind kind, UUID uuid) {
            this.gatt = gatt; this.kind = kind; this.uuid = uuid;
        }
    }

    private static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");

    private final Context ctx;
    private final BluetoothDevice device;
    private final Listener listener;
    private final PushLog log;
    private volatile BluetoothGatt gatt;
    private volatile boolean connected;
    private volatile CountDownLatch connectLatch, discoverLatch;
    private volatile int discoverStatus = -1;
    private volatile PendingOp pendingOp;

    public Ble(Context ctx, BluetoothDevice device, Listener listener, PushLog log) {
        this.ctx = ctx; this.device = device; this.listener = listener; this.log = log;
    }

    public boolean isConnected() { return connected; }
    public BluetoothDevice device() { return device; }

    private final BluetoothGattCallback cb = new BluetoothGattCallback() {
        @Override public void onConnectionStateChange(BluetoothGatt g, int status, int state) {
            if (g != gatt) return;
            if (state == BluetoothProfile.STATE_CONNECTED) {
                connected = true;
                CountDownLatch l = connectLatch; if (l != null) l.countDown();
            } else if (state == BluetoothProfile.STATE_DISCONNECTED) {
                boolean was = connected;
                connected = false;
                CountDownLatch l = connectLatch; if (l != null) l.countDown();
                l = discoverLatch; if (l != null) l.countDown();
                PendingOp op = pendingOp;
                if (op != null && op.gatt == g) { op.status = -1; op.latch.countDown(); }
                if (was) listener.onDisconnected(status);
                else log.add(L.s("Bluetooth® 连接失败，status=", "Bluetooth connection failed, status=") + status);
            }
        }
        @Override public void onServicesDiscovered(BluetoothGatt g, int status) {
            if (g != gatt) return;
            discoverStatus = status;
            CountDownLatch l = discoverLatch; if (l != null) l.countDown();
        }
        @Override public void onCharacteristicRead(BluetoothGatt g, BluetoothGattCharacteristic c, byte[] value, int status) {
            done(g, OpKind.READ, c.getUuid(), status, value);
        }
        @SuppressWarnings("deprecation")
        @Override public void onCharacteristicRead(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
            if (Build.VERSION.SDK_INT < 33) done(g, OpKind.READ, c.getUuid(), status, c.getValue());
        }
        @Override public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
            done(g, OpKind.WRITE, c.getUuid(), status, null);
        }
        @Override public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor d, int status) {
            UUID ch = d.getCharacteristic() != null ? d.getCharacteristic().getUuid() : null;
            done(g, OpKind.DESCRIPTOR, ch, status, null);
        }
        @Override public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c, byte[] value) {
            if (g != gatt) return;
            listener.onNotify(c.getUuid(), value);
        }
        @SuppressWarnings("deprecation")
        @Override public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c) {
            if (g != gatt) return;
            if (Build.VERSION.SDK_INT < 33) listener.onNotify(c.getUuid(), c.getValue());
        }
    };

    private void done(BluetoothGatt g, OpKind kind, UUID uuid, int status, byte[] value) {
        PendingOp op = pendingOp;
        if (op == null || op.gatt != g || op.kind != kind || (op.uuid != null && !op.uuid.equals(uuid))) return;
        op.status = status;
        op.value = value;
        op.latch.countDown();
    }

    /** Connects and discovers the services. */
    public void connect(long timeoutMs) throws BleException, InterruptedException {
        close();
        connectLatch = new CountDownLatch(1);
        gatt = device.connectGatt(ctx, false, cb, BluetoothDevice.TRANSPORT_LE);
        if (gatt == null) throw new BleException(L.s("connectGatt 返回空", "connectGatt returned nothing"));
        if (!connectLatch.await(timeoutMs, TimeUnit.MILLISECONDS) || !connected) {
            close();
            throw new BleException(L.s("无法通过 Bluetooth® 连接照相机", "Cannot connect to the camera over Bluetooth"));
        }
        discoverLatch = new CountDownLatch(1);
        discoverStatus = -1;
        if (!gatt.discoverServices()) throw new BleException(L.s("discoverServices 失败", "discoverServices failed"));
        if (!discoverLatch.await(15, TimeUnit.SECONDS) || !connected || discoverStatus != BluetoothGatt.GATT_SUCCESS) {
            throw new BleException(L.s("无法读取照相机的 Bluetooth® 服务（status=", "Cannot read the camera's Bluetooth services (status=") + discoverStatus + L.s("）", ")"));
        }
    }

    public boolean isBonded() { return device.getBondState() == BluetoothDevice.BOND_BONDED; }

    /**
     * Pairs over the current connection. The camera has to be in pairing mode; Android shows the number,
     * the camera shows the same number and the user confirms on both.
     */
    public void bond(long timeoutMs) throws BleException, InterruptedException {
        if (isBonded()) return;
        final CountDownLatch l = new CountDownLatch(1);
        final int[] last = {BluetoothDevice.BOND_NONE};
        BroadcastReceiver r = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent i) {
                BluetoothDevice d = Build.VERSION.SDK_INT >= 33
                        ? i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice.class)
                        : legacyDevice(i);
                if (d == null || !d.getAddress().equals(device.getAddress())) return;
                int s = i.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE, BluetoothDevice.BOND_NONE);
                int prev = i.getIntExtra(BluetoothDevice.EXTRA_PREVIOUS_BOND_STATE, BluetoothDevice.BOND_NONE);
                last[0] = s;
                if (s == BluetoothDevice.BOND_BONDED || (s == BluetoothDevice.BOND_NONE && prev == BluetoothDevice.BOND_BONDING)) l.countDown();
            }
        };
        IntentFilter f = new IntentFilter(BluetoothDevice.ACTION_BOND_STATE_CHANGED);
        if (Build.VERSION.SDK_INT >= 33) ctx.registerReceiver(r, f, Context.RECEIVER_EXPORTED);
        else ctx.registerReceiver(r, f);
        try {
            if (!device.createBond()) throw new BleException(L.s("未能开始配对", "Could not start pairing"));
            if (!l.await(timeoutMs, TimeUnit.MILLISECONDS)) throw new BleException(L.s("配对超时", "Pairing timed out"));
            if (last[0] != BluetoothDevice.BOND_BONDED) throw new BleException(L.s("配对失败：请将照相机设为配对状态，并在两端确认验证码", "Pairing failed: put the camera in pairing mode and confirm the number on both"));
        } finally {
            ctx.unregisterReceiver(r);
        }
    }

    @SuppressWarnings("deprecation")
    private static BluetoothDevice legacyDevice(Intent i) { return i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE); }

    private BluetoothGattCharacteristic find(UUID svc, UUID ch) throws BleException {
        if (gatt == null) throw new BleException(L.s("没有 Bluetooth® 连接", "No Bluetooth connection"));
        BluetoothGattService s = gatt.getService(svc);
        BluetoothGattCharacteristic c = s == null ? null : s.getCharacteristic(ch);
        if (c == null) throw new BleException(L.s("照相机没有特征值 ", "The camera has no characteristic ") + ch);
        return c;
    }

    private byte[] await(PendingOp op, String what) throws BleException, InterruptedException {
        try {
            if (!op.latch.await(10, TimeUnit.SECONDS)) throw new BleException(what + L.s(" 超时", " timed out"), true);
            if (!connected) throw new BleException(what + L.s(" 操作时 Bluetooth® 断开", ": Bluetooth dropped"), true);
            if (op.status != BluetoothGatt.GATT_SUCCESS) throw new BleException(what + L.s(" 失败（GATT 错误 0x", " failed (GATT error 0x") + Integer.toHexString(op.status) + L.s("）", ")"));
            return op.value == null ? new byte[0] : op.value;
        } finally {
            if (pendingOp == op) pendingOp = null;
        }
    }

    @SuppressWarnings("deprecation")
    public byte[] read(UUID svc, UUID ch) throws BleException, InterruptedException {
        BluetoothGattCharacteristic c = find(svc, ch);
        PendingOp op = new PendingOp(gatt, OpKind.READ, ch);
        pendingOp = op;
        if (!gatt.readCharacteristic(c)) {
            if (pendingOp == op) pendingOp = null;
            throw new BleException(L.s("读取 ", "Read ") + ch + L.s(" 未能发送", " could not be sent"));
        }
        return await(op, L.s("读取 ", "Read ") + short8(ch));
    }

    @SuppressWarnings("deprecation")
    public void write(UUID svc, UUID ch, byte[] value) throws BleException, InterruptedException {
        BluetoothGattCharacteristic c = find(svc, ch);
        PendingOp op = new PendingOp(gatt, OpKind.WRITE, ch);
        pendingOp = op;
        boolean sent;
        if (Build.VERSION.SDK_INT >= 33) {
            sent = gatt.writeCharacteristic(c, value, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == android.bluetooth.BluetoothStatusCodes.SUCCESS;
        } else {
            c.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);
            c.setValue(value);
            sent = gatt.writeCharacteristic(c);
        }
        if (!sent) {
            if (pendingOp == op) pendingOp = null;
            throw new BleException(L.s("写入 ", "Write ") + ch + L.s(" 未能发送", " could not be sent"));
        }
        await(op, L.s("写入 ", "Write ") + short8(ch));
    }

    @SuppressWarnings("deprecation")
    public void subscribe(UUID svc, UUID ch) throws BleException, InterruptedException {
        BluetoothGattCharacteristic c = find(svc, ch);
        if (!gatt.setCharacteristicNotification(c, true)) throw new BleException(L.s("开启通知失败 ", "Cannot turn on notifications for ") + ch);
        BluetoothGattDescriptor d = c.getDescriptor(CCCD);
        if (d == null) return;
        byte[] v = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE;
        PendingOp op = new PendingOp(gatt, OpKind.DESCRIPTOR, ch);
        pendingOp = op;
        boolean sent;
        if (Build.VERSION.SDK_INT >= 33) sent = gatt.writeDescriptor(d, v) == android.bluetooth.BluetoothStatusCodes.SUCCESS;
        else { d.setValue(v); sent = gatt.writeDescriptor(d); }
        if (!sent) {
            if (pendingOp == op) pendingOp = null;
            throw new BleException(L.s("订阅 ", "Subscribe ") + ch + L.s(" 未能发送", " could not be sent"));
        }
        await(op, L.s("订阅 ", "Subscribe ") + short8(ch));
    }

    public void close() {
        BluetoothGatt g = gatt;
        gatt = null;
        pendingOp = null;
        connected = false;
        if (g != null) {
            try { g.disconnect(); } catch (Exception ignored) { }
            try { g.close(); } catch (Exception ignored) { }
        }
    }

    static String short8(UUID u) { return u.toString().substring(0, 8).toUpperCase(Locale.ROOT); }
}
