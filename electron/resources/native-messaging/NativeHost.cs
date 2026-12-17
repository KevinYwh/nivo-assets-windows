using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Threading.Tasks;

internal static class NativeHost
{
    private const string AllowedOrigin = "chrome-extension://flilpochanhekjfoclnbgdmnhdgcghbp/";

    public static int Main(string[] args)
    {
        if (args.Length < 1 || (args[0] != AllowedOrigin && args[0] != AllowedOrigin.TrimEnd('/'))) return 2;
        var pipeName = "nivo-assets-" + Guid.NewGuid().ToString("N");
        var appPath = Environment.GetEnvironmentVariable("NIVO_NATIVE_APP_PATH");
        var appDirectory = Environment.GetEnvironmentVariable("NIVO_NATIVE_APP_DIRECTORY");
        var devConfig = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "nivo-dev-host.txt");
        if (String.IsNullOrEmpty(appPath) && File.Exists(devConfig)) {
            var paths = File.ReadAllLines(devConfig);
            if (paths.Length == 2 && Path.IsPathRooted(paths[0]) && Path.IsPathRooted(paths[1]) && Directory.Exists(paths[1])) {
                appPath = paths[0];
                appDirectory = paths[1];
            }
        }
        if (String.IsNullOrEmpty(appPath)) appPath = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "..", "Nivo Assets.exe"));
        if (!File.Exists(appPath)) return 3;
        var launchArguments = (String.IsNullOrEmpty(appDirectory) ? "" : "\"" + appDirectory + "\" ") +
            "--nivo-native-pipe=" + pipeName + " \"" + args[0] + "\"";

        using (var pipe = new NamedPipeServerStream(pipeName, PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous))
        using (var process = Process.Start(new ProcessStartInfo {
            FileName = appPath,
            Arguments = launchArguments,
            UseShellExecute = false,
            CreateNoWindow = true,
            WindowStyle = ProcessWindowStyle.Hidden
        }))
        {
            if (process == null) return 4;
            var connection = pipe.BeginWaitForConnection(null, null);
            if (!connection.AsyncWaitHandle.WaitOne(15000)) {
                if (!process.HasExited) process.Kill();
                return 5;
            }
            pipe.EndWaitForConnection(connection);
            var input = Task.Run(() => Console.OpenStandardInput().CopyTo(pipe));
            var output = Task.Run(() => pipe.CopyTo(Console.OpenStandardOutput()));
            var exited = Task.Run(() => { process.WaitForExit(); });
            Task.WaitAny(input, output, exited);
            try { pipe.Flush(); } catch { }
            if (!process.HasExited) process.Kill();
            return 0;
        }
    }
}
