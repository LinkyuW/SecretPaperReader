using System;
using System.Drawing;
using System.Windows.Forms;

internal sealed class ScreenColorPicker : Form
{
    public Point? Position { get; private set; }

    public ScreenColorPicker()
    {
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false;
        TopMost = true;
        Cursor = Cursors.Cross;
        BackColor = Color.Black;
        Opacity = .012;
        Bounds = SystemInformation.VirtualScreen;
    }

    protected override void OnMouseUp(MouseEventArgs args)
    {
        base.OnMouseUp(args);
        if (args.Button == MouseButtons.Left)
        {
            Position = PointToScreen(args.Location);
            DialogResult = DialogResult.OK;
        }
        else if (args.Button == MouseButtons.Right)
        {
            DialogResult = DialogResult.Cancel;
        }
    }

    protected override bool ProcessCmdKey(ref Message message, Keys keyData)
    {
        if (keyData != Keys.Escape) return base.ProcessCmdKey(ref message, keyData);
        DialogResult = DialogResult.Cancel;
        return true;
    }

    protected override void OnDeactivate(EventArgs args)
    {
        base.OnDeactivate(args);
        if (Visible && DialogResult == DialogResult.None) DialogResult = DialogResult.Cancel;
    }

}
