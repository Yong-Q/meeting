package cn.tongxi.meeting;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.TextView;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

public final class MainActivity extends Activity {
    private EditText address;
    private TextView feedback;
    private SharedPreferences preferences;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.main);
        if (Build.VERSION.SDK_INT >= 35) {
            findViewById(R.id.root).setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
        }
        address = findViewById(R.id.address);
        feedback = findViewById(R.id.feedback);
        preferences = getSharedPreferences("connection", MODE_PRIVATE);
        if (state == null) {
            address.setText(preferences.getString("origin", ""));
            readShare(getIntent());
        }
        findViewById(R.id.connect).setOnClickListener(view -> connect());
        address.setOnEditorActionListener((view, id, event) -> {
            if (id != EditorInfo.IME_ACTION_GO) return false;
            connect();
            return true;
        });
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        readShare(intent);
    }

    private void readShare(Intent intent) {
        if (!Intent.ACTION_SEND.equals(intent.getAction())) return;
        String shared = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (shared == null) return;
        for (String word : shared.trim().split("\\s+")) {
            if (word.regionMatches(true, 0, "https://", 0, 8)) {
                address.setText(word);
                feedback.setVisibility(View.GONE);
                return;
            }
        }
        error("分享内容中没有 HTTPS 会议链接。");
    }

    private void error(String message) {
        feedback.setText(message);
        feedback.setVisibility(View.VISIBLE);
    }

    private void connect() {
        URI url;
        try {
            url = new URI(address.getText().toString().trim());
            if (!"https".equalsIgnoreCase(url.getScheme()) || url.getHost() == null
                    || url.getRawUserInfo() != null || url.getPort() == 0 || url.getPort() > 65535) {
                throw new URISyntaxException("", "Invalid meeting URL");
            }
        } catch (URISyntaxException invalid) {
            error("请输入有效的 HTTPS 服务器地址或完整的会议邀请链接。");
            return;
        }
        String origin = "https://" + url.getHost().toLowerCase(Locale.ROOT);
        if (url.getPort() != -1 && url.getPort() != 443) origin += ":" + url.getPort();
        final String server = origin;
        final Uri target = Uri.parse(url.toASCIIString()).normalizeScheme();
        String saved = preferences.getString("origin", "");
        if (!saved.isEmpty() && !saved.equals(server)) {
            new AlertDialog.Builder(this).setTitle("切换会议服务器？")
                    .setMessage(server).setNegativeButton("取消", null)
                    .setPositiveButton("连接", (dialog, which) -> openMeeting(target, server)).show();
        } else openMeeting(target, server);
    }

    private void openMeeting(Uri target, String origin) {
        Intent open = new Intent(Intent.ACTION_VIEW, target).addCategory(Intent.CATEGORY_BROWSABLE);
        // These documented Custom Tabs extras are ignored by ordinary browsers.
        Bundle extras = new Bundle();
        extras.putBinder("android.support.customtabs.extra.SESSION", null);
        open.putExtras(extras);
        open.putExtra("android.support.customtabs.extra.TOOLBAR_COLOR", 0xff254e45);
        open.putExtra("android.support.customtabs.extra.TITLE_VISIBILITY", 1);
        Intent browserProbe = new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.invalid/"))
                .addCategory(Intent.CATEGORY_BROWSABLE);
        ResolveInfo defaultBrowser = getPackageManager().resolveActivity(browserProbe, android.content.pm.PackageManager.MATCH_DEFAULT_ONLY);
        if (defaultBrowser != null && !"android".equals(defaultBrowser.activityInfo.packageName)) {
            open.setPackage(defaultBrowser.activityInfo.packageName);
        }
        try {
            startActivity(open);
            preferences.edit().putString("origin", origin).apply();
            address.setText(origin);
            feedback.setVisibility(View.GONE);
        } catch (ActivityNotFoundException missing) {
            error("手机上没有可打开 HTTPS 网页的浏览器。请安装或启用浏览器后重试。");
        }
    }
}
