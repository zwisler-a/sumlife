package app.sumlife.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ServerUrlTest {
    @Test
    fun addsHttpsAndDropsPaths() {
        assertEquals("https://sumlife.example.de", ServerUrl.normalize("sumlife.example.de"))
        assertEquals("https://sumlife.example.de", ServerUrl.normalize("  https://Sumlife.Example.de/heute?x=1 "))
        assertEquals("http://192.168.1.20:8090", ServerUrl.normalize("http://192.168.1.20:8090/"))
    }

    @Test
    fun rejectsInvalidInput() {
        assertNull(ServerUrl.normalize(""))
        assertNull(ServerUrl.normalize("ftp://example.de"))
        assertNull(ServerUrl.normalize("java script:alert(1)"))
        assertNull(ServerUrl.normalize("https://user:pw@example.de"))
    }
}
